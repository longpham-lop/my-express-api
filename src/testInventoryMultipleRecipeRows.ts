
import sequelize from "./config/db";
import { QueryTypes, Transaction } from "sequelize";
import {
  consumeInventoryForOrderItem,
  InventoryConsumptionError,
} from "./services/InventoryConsumptionService";

const runTest = async (): Promise<void> => {
  let transaction: Transaction | undefined;

  try {
    transaction = await sequelize.transaction();

    // 1. Lấy người tạo từ giao dịch xuất kho đã tồn tại.
    const users = await sequelize.query<{ id: number }>(
      `
      SELECT created_by AS id
      FROM inventory_transactions
      WHERE reference_type = 'order_item'
        AND reference_id = 81
        AND type = 'export'
      LIMIT 1
      `,
      {
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    if (users.length === 0) {
      throw new Error("Không tìm thấy created_by.");
    }

    const createdBy = Number(users[0].id);

    // 2. Tạo món kiểm thử.
    const menuItems = await sequelize.query<{ id: number }>(
      `
      INSERT INTO menu_items (
        name,
        price,
        category_id,
        "isActive",
        is_deleted,
        "createdAt",
        "updatedAt",
        recipe_calculation_type
      )
      VALUES (
        'TEST_MULTIPLE_RECIPE_ROWS',
        10000,
        7,
        true,
        false,
        NOW(),
        NOW(),
        'per_serving'
      )
      RETURNING id
      `,
      {
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    if (menuItems.length === 0) {
      throw new Error("Không tạo được món kiểm thử.");
    }

    const menuItemId = Number(menuItems[0].id);

    // 3. Tạo hai dòng công thức cùng sử dụng Thịt bò Úc.
    // Dòng 1: 300 g.
    // Dòng 2: 200 g.
    await sequelize.query(
      `
      INSERT INTO recipe_items (
        menu_item_id,
        ingredient_id,
        quantity,
        unit,
        "createdAt",
        "updatedAt"
      )
      VALUES
        (:menuItemId, 1, 300, 'g', NOW(), NOW()),
        (:menuItemId, 1, 200, 'g', NOW(), NOW())
      `,
      {
        replacements: { menuItemId },
        transaction,
      }
    );

    // 4. Lấy tồn kho ban đầu.
    const stockBefore = await sequelize.query<{
      quantity: string;
    }>(
      `
      SELECT quantity::text AS quantity
      FROM branch_inventory
      WHERE branch_id = 1
        AND ingredient_id = 1
      `,
      {
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    if (stockBefore.length === 0) {
      throw new Error(
        "Không tìm thấy tồn kho Thịt bò Úc tại chi nhánh 1."
      );
    }

    const initialStock = Number(stockBefore[0].quantity);

    console.log("Menu Item ID:", menuItemId);
    console.log("Ingredient ID: 1 - Thịt bò Úc");
    console.log("Cong thuc dong 1: 300 g");
    console.log("Cong thuc dong 2: 200 g");
    console.log("Tong dinh luong: 500 g");
    console.log("Ton kho ban dau:", initialStock, "kg");

    // 5. Gọi service xuất kho.
    const exportedIngredients =
      await consumeInventoryForOrderItem(
        {
          orderItemId: 987654324,
          orderId: 987654324,
          branchId: 1,
          menuItemId,
          orderItemQuantity: 1,
          createdBy,
        },
        transaction
      );

    console.log(
      "So nguyen lieu duoc gom de xuat:",
      exportedIngredients.length
    );

    // Hai dòng cùng ingredient_id phải được gom thành một.
    if (exportedIngredients.length !== 1) {
      throw new Error(
        `FAIL: Mong doi 1 nguyen lieu sau khi gom, nhung nhan duoc ${exportedIngredients.length}.`
      );
    }

    // 6. Kiểm tra tồn kho ngay trong transaction.
    const stockDuring = await sequelize.query<{
      quantity: string;
    }>(
      `
      SELECT quantity::text AS quantity
      FROM branch_inventory
      WHERE branch_id = 1
        AND ingredient_id = 1
      `,
      {
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    if (stockDuring.length === 0) {
      throw new Error("Không tìm thấy tồn kho sau khi xuất.");
    }

    const currentStock = Number(stockDuring[0].quantity);
    const expectedStock = initialStock - 0.5;

    console.log(
      "Ton kho trong transaction:",
      currentStock,
      "kg"
    );
    console.log(
      "Luong tieu hao mong doi:",
      "0.500 kg"
    );

    if (Math.abs(currentStock - expectedStock) > 0.000001) {
      throw new Error(
        `FAIL: Ton kho sai. Mong doi ${expectedStock}, nhan duoc ${currentStock}.`
      );
    }

    console.log(
      "PASS: Hai dong cong thuc da duoc gom thanh 0.5 kg."
    );

    // 7. Rollback toàn bộ dữ liệu kiểm thử.
    await transaction.rollback();
    transaction = undefined;

    console.log("Da rollback transaction.");

    // 8. Kiểm tra tồn kho thực tế sau rollback.
    const stockAfter = await sequelize.query<{
      quantity: string;
    }>(
      `
      SELECT quantity::text AS quantity
      FROM branch_inventory
      WHERE branch_id = 1
        AND ingredient_id = 1
      `,
      {
        type: QueryTypes.SELECT,
      }
    );

    if (stockAfter.length === 0) {
      throw new Error(
        "Không tìm thấy tồn kho sau rollback."
      );
    }

    const finalStock = Number(stockAfter[0].quantity);

    console.log(
      "Ton kho thuc te sau rollback:",
      finalStock,
      "kg"
    );

    if (Math.abs(finalStock - initialStock) > 0.000001) {
      throw new Error(
        "FAIL: Ton kho thuc te da thay doi sau rollback."
      );
    }

    console.log(
      "PASS: Ton kho khong thay doi sau rollback."
    );

    console.log(
      "\nHOAN THANH: KIEM THU GOM NHIEU DONG CONG THUC."
    );
  } catch (error: unknown) {
    if (error instanceof InventoryConsumptionError) {
      console.error("INVENTORY ERROR:", error.message);
    } else {
      console.error("TEST ERROR:", error);
    }

    if (transaction) {
      await transaction.rollback();
      transaction = undefined;
      console.log("Da rollback transaction do loi.");
    }

    process.exitCode = 1;
  } finally {
    await sequelize.close();
  }
};

void runTest();
