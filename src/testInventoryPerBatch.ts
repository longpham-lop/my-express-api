
import { QueryTypes } from "sequelize";
import sequelize from "./config/db";
import {
  consumeInventoryForOrderItem,
} from "./services/InventoryConsumptionService";

const TEST_ORDER_ITEM_ID = 987654321;
const TEST_ORDER_ID = 987654321;
const BRANCH_ID = 1;
const INGREDIENT_ID = 1;

const main = async (): Promise<void> => {
  const transaction = await sequelize.transaction();

  try {
    // Lấy user đã tạo giao dịch xuất kho trước đó.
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

    // Tạo món thử nghiệm: 1 mẻ = 10 phần.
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
        'TEST_PER_BATCH',
        1,
        7,
        'Mon phuc vu kiem thu cong thuc theo me',
        true,
        false,
        NOW(),
        NOW(),
        1,
        'per_batch',
        10
      )
      `,
      {
        bind: { menuItemId },
        transaction,
      }
    );

    // Công thức: 2 kg thịt bò Úc / 10 phần.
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
        2,
        'kg',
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
    console.log("Cong thuc: 2 kg / 10 phan");
    console.log("So luong mon dat: 5 phan");

    // Gọi service với 5 phần.
    await consumeInventoryForOrderItem(
      {
        orderItemId: TEST_ORDER_ITEM_ID,
        orderId: TEST_ORDER_ID,
        branchId: BRANCH_ID,
        menuItemId,
        orderItemQuantity: 5,
        createdBy,
      },
      transaction
    );

    // Kiểm tra tồn kho sau khi giả lập xuất kho.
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

    if (Math.abs(consumed - 1) > 0.000001) {
      throw new Error(
        `SAI: Can xuat 1 kg nhung thuc te xuat ${consumed} kg.`
      );
    }

    console.log(
      "PASS: Cong thuc per_batch tinh dung luong nguyen lieu."
    );
  } catch (error: unknown) {
    console.error("FAIL:", error);
    process.exitCode = 1;
  } finally {
    // Rollback cả món thử nghiệm, công thức và giao dịch xuất kho.
    await transaction.rollback();
    console.log("Da rollback transaction.");

    // Kiểm tra tồn kho thực tế sau rollback.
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
