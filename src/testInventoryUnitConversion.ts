
import { QueryTypes } from "sequelize";
import sequelize from "./config/db";
import {
  consumeInventoryForOrderItem,
} from "./services/InventoryConsumptionService";

const TEST_ORDER_ITEM_ID = 987654322;
const TEST_ORDER_ID = 987654322;

const BRANCH_ID = 1;
const INGREDIENT_ID = 1;

const main = async (): Promise<void> => {
  const transaction = await sequelize.transaction();

  try {
    // Lấy một user hợp lệ từ lịch sử xuất kho.
    const userRows = await sequelize.query<{
      id: number | string;
    }>(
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

    if (userRows.length === 0) {
      throw new Error("Khong tim thay created_by hop le.");
    }

    const createdBy = Number(userRows[0].id);

    // Tạo ID món thử nghiệm.
    const menuRows = await sequelize.query<{
      id: number | string;
    }>(
      `SELECT nextval('menu_items_id_seq') AS id`,
      {
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    const menuItemId = Number(menuRows[0].id);

    // Tạo món thử nghiệm theo khẩu phần.
    await sequelize.query(
      `
      INSERT INTO menu_items (
        id,
        name,
        price,
        category_id,
        description,
        "isActive",
        is_deleted,
        "createdAt",
        "updatedAt",
        branch_id,
        recipe_calculation_type,
        batch_yield
      )
      VALUES (
        $menuItemId,
        'TEST_UNIT_CONVERSION',
        1,
        7,
        'Kiem thu quy doi g sang kg',
        true,
        false,
        NOW(),
        NOW(),
        1,
        'per_serving',
        NULL
      )
      `,
      {
        bind: { menuItemId },
        transaction,
      }
    );

    // Công thức yêu cầu 500 g Thịt bò Úc / 1 phần.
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
        $menuItemId,
        $ingredientId,
        500,
        'g',
        NOW(),
        NOW()
      )
      `,
      {
        bind: {
          menuItemId,
          ingredientId: INGREDIENT_ID,
        },
        transaction,
      }
    );

    // Đọc tồn kho ban đầu.
    const beforeRows = await sequelize.query<{
      quantity: string | number;
    }>(
      `
      SELECT quantity
      FROM branch_inventory
      WHERE branch_id = $branchId
        AND ingredient_id = $ingredientId
      `,
      {
        bind: {
          branchId: BRANCH_ID,
          ingredientId: INGREDIENT_ID,
        },
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    if (beforeRows.length === 0) {
      throw new Error("Khong tim thay ton kho nguyen lieu.");
    }

    const beforeStock = Number(beforeRows[0].quantity);

    console.log("Menu Item ID:", menuItemId);
    console.log("Ton kho ban dau:", beforeStock, "kg");
    console.log("Cong thuc: 500 g / 1 phan");
    console.log("So luong mon dat: 1 phan");

    // Gọi service xuất kho.
    await consumeInventoryForOrderItem(
      {
        orderItemId: TEST_ORDER_ITEM_ID,
        orderId: TEST_ORDER_ID,
        branchId: BRANCH_ID,
        menuItemId,
        orderItemQuantity: 1,
        createdBy,
      },
      transaction
    );

    // Đọc tồn kho sau khi giả lập xuất kho.
    const afterRows = await sequelize.query<{
      quantity: string | number;
    }>(
      `
      SELECT quantity
      FROM branch_inventory
      WHERE branch_id = $branchId
        AND ingredient_id = $ingredientId
      `,
      {
        bind: {
          branchId: BRANCH_ID,
          ingredientId: INGREDIENT_ID,
        },
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    const afterStock = Number(afterRows[0].quantity);
    const consumed = beforeStock - afterStock;

    console.log("Ton kho sau khi xuat gia lap:", afterStock, "kg");
    console.log("Luong tieu hao:", consumed, "kg");

    // Kiểm tra chính xác lượng tiêu thụ.
    if (Math.abs(consumed - 0.5) > 0.000001) {
      throw new Error(
        `SAI: Can xuat 0.5 kg nhung thuc te xuat ${consumed} kg.`
      );
    }

    // Kiểm tra tồn kho sau xuất.
    if (Math.abs(afterStock - 9.498) > 0.000001) {
      throw new Error(
        `SAI: Ton kho mong doi 9.498 kg, thuc te ${afterStock} kg.`
      );
    }

    console.log(
      "PASS: Service da quy doi 500 g thanh 0.5 kg."
    );
  } catch (error: unknown) {
    console.error("FAIL:", error);
    process.exitCode = 1;
  } finally {
    // Không lưu dữ liệu kiểm thử.
    await transaction.rollback();
    console.log("Da rollback transaction.");

    // Kiểm tra tồn kho thực tế.
    try {
      const rows = await sequelize.query<{
        quantity: string | number;
      }>(
        `
        SELECT quantity
        FROM branch_inventory
        WHERE branch_id = 1
          AND ingredient_id = 1
        `,
        { type: QueryTypes.SELECT }
      );

      console.log(
        "Ton kho thuc te sau rollback:",
        Number(rows[0].quantity),
        "kg"
      );
    } finally {
      await sequelize.close();
    }
  }
};

void main();
