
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
      throw new Error(
        "Không tìm thấy created_by để kiểm thử."
      );
    }

    const createdBy = Number(users[0].id);

    // 2. Tạo món kiểm thử tạm thời.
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
        'TEST_INVALID_UNIT',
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
      throw new Error(
        "Không tạo được món ăn kiểm thử."
      );
    }

    const menuItemId = Number(menuItems[0].id);

    // 3. Tạo công thức sai đơn vị.
    // Thịt bò Úc ID 1 có đơn vị tồn kho là kg.
    // Cố tình khai báo đơn vị công thức là lít.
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
      VALUES (
        :menuItemId,
        1,
        1,
        'lít',
        NOW(),
        NOW()
      )
      `,
      {
        replacements: { menuItemId },
        transaction,
      }
    );

    // 4. Ghi nhận tồn kho trước khi kiểm thử.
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

    console.log("Menu Item ID:", menuItemId);
    console.log(
      "Ton kho ban dau:",
      stockBefore[0].quantity,
      "kg"
    );
    console.log("Cong thuc: 1 lit / 1 phan");
    console.log("Don vi ton kho: kg");

    // 5. Gọi service và xác nhận lỗi chuyển đổi đơn vị.
    let caughtExpectedError = false;

    try {
      await consumeInventoryForOrderItem(
        {
          orderItemId: 987654323,
          orderId: 987654323,
          branchId: 1,
          menuItemId,
          orderItemQuantity: 1,
          createdBy,
        },
        transaction
      );
    } catch (error: unknown) {
      if (!(error instanceof InventoryConsumptionError)) {
        throw error;
      }

      const expectedMessage =
        'Không thể chuyển đổi đơn vị "lít" sang "kg".';

      if (error.message !== expectedMessage) {
        throw new Error(
          `Sai thong bao loi. Nhan duoc: ${error.message}`
        );
      }

      caughtExpectedError = true;

      console.log(
        "PASS: Service da chan don vi khong tuong thich."
      );
      console.log(error.message);
    }

    if (!caughtExpectedError) {
      throw new Error(
        "FAIL: Service khong chan don vi khong tuong thich."
      );
    }

    // 6. Rollback toàn bộ dữ liệu kiểm thử.
    await transaction.rollback();
    transaction = undefined;

    console.log("Da rollback transaction.");

    // 7. Kiểm tra tồn kho thực tế sau rollback.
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
        "Không tìm thấy tồn kho sau khi rollback."
      );
    }

    console.log(
      "Ton kho thuc te sau rollback:",
      stockAfter[0].quantity,
      "kg"
    );

    if (
      stockBefore[0].quantity !==
      stockAfter[0].quantity
    ) {
      throw new Error(
        "FAIL: Ton kho da thay doi sau khi kiem thu."
      );
    }

    console.log(
      "PASS: Ton kho khong bi thay doi."
    );

    console.log(
      "\nHOAN THANH: KIEM THU DON VI NGUYEN LIEU KHONG TUONG THICH."
    );
  } catch (error: unknown) {
    console.error("TEST ERROR:", error);

    if (transaction) {
      await transaction.rollback();
      transaction = undefined;
    }

    process.exitCode = 1;
  } finally {
    await sequelize.close();
  }
};

void runTest();
