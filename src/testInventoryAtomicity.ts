
import sequelize from "./config/db";
import { QueryTypes, Transaction } from "sequelize";
import {
  consumeInventoryForOrderItem,
  InventoryConsumptionError,
} from "./services/InventoryConsumptionService";

const TEST_ORDER_ITEM_ID = 987654325;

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

    // 2. Lấy tồn kho thực tế ban đầu của hai nguyên liệu.
    const originalStocks = await sequelize.query<{
      ingredient_id: number;
      quantity: string;
    }>(
      `
      SELECT ingredient_id, quantity::text AS quantity
      FROM branch_inventory
      WHERE branch_id = 1
        AND ingredient_id IN (19, 20)
      ORDER BY ingredient_id
      `,
      {
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    if (originalStocks.length !== 2) {
      throw new Error(
        "Không tìm thấy đầy đủ tồn kho Tôm và Bột mì."
      );
    }

    const shrimpStock = Number(
      originalStocks.find((item) => item.ingredient_id === 19)?.quantity
    );

    const flourStock = Number(
      originalStocks.find((item) => item.ingredient_id === 20)?.quantity
    );

    if (
      !Number.isFinite(shrimpStock) ||
      !Number.isFinite(flourStock) ||
      shrimpStock < 1
    ) {
      throw new Error("Tồn kho ban đầu không hợp lệ.");
    }

    // 3. Tạo món kiểm thử tạm thời.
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
        'TEST_INVENTORY_ATOMICITY',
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

    // 4. Tạo công thức gồm hai nguyên liệu.
    // Tôm: 1 kg.
    // Bột mì: 1 kg.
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
        (:menuItemId, 19, 1, 'kg', NOW(), NOW()),
        (:menuItemId, 20, 1, 'kg', NOW(), NOW())
      `,
      {
        replacements: { menuItemId },
        transaction,
      }
    );

    // 5. Giả lập Bột mì chỉ còn 0.5 kg.
    await sequelize.query(
      `
      UPDATE branch_inventory
      SET quantity = 0.5
      WHERE branch_id = 1
        AND ingredient_id = 20
      `,
      { transaction }
    );

    console.log("Menu Item ID:", menuItemId);
    console.log("Ingredient 19 - Tom:");
    console.log("Ton kho:", shrimpStock, "kg");
    console.log("Can xuat: 1 kg");
    console.log("Ingredient 20 - Bot mi:");
    console.log("Ton kho gia lap: 0.5 kg");
    console.log("Can xuat: 1 kg");

    // 6. Gọi service và xác nhận bị từ chối.
    let caughtExpectedError = false;

    try {
      await consumeInventoryForOrderItem(
        {
          orderItemId: TEST_ORDER_ITEM_ID,
          orderId: TEST_ORDER_ITEM_ID,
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

      if (
        !error.message.includes("không đủ tồn kho") ||
        !error.message.includes("Bột mì")
      ) {
        throw new Error(
          `Service trả về lỗi không như mong đợi: ${error.message}`
        );
      }

      caughtExpectedError = true;

      console.log(
        "PASS: Service da chan xuat kho khi mot nguyen lieu khong du."
      );
      console.log(error.message);
    }

    if (!caughtExpectedError) {
      throw new Error(
        "FAIL: Service khong chan xuat kho khi thieu nguyen lieu."
      );
    }

    // 7. Kiểm tra tồn kho ngay trong transaction sau lỗi.
    const stocksDuring = await sequelize.query<{
      ingredient_id: number;
      quantity: string;
    }>(
      `
      SELECT ingredient_id, quantity::text AS quantity
      FROM branch_inventory
      WHERE branch_id = 1
        AND ingredient_id IN (19, 20)
      ORDER BY ingredient_id
      `,
      {
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    const shrimpDuring = Number(
      stocksDuring.find((item) => item.ingredient_id === 19)?.quantity
    );

    const flourDuring = Number(
      stocksDuring.find((item) => item.ingredient_id === 20)?.quantity
    );

    console.log("Ton kho trong transaction sau loi:");
    console.log("Tom:", shrimpDuring, "kg");
    console.log("Bot mi:", flourDuring, "kg");

    if (Math.abs(shrimpDuring - shrimpStock) > 0.000001) {
      throw new Error(
        "FAIL: Ton kho Tom da bi tru du khong du dieu kien xuat."
      );
    }

    if (Math.abs(flourDuring - 0.5) > 0.000001) {
      throw new Error(
        "FAIL: Ton kho Bot mi khong dung muc gia lap."
      );
    }

    console.log(
      "PASS: Khong co nguyen lieu nao bi xuat mot phan."
    );

    // 8. Kiểm tra không có giao dịch xuất kho được tạo.
    const exportTransactions = await sequelize.query<{
      total: string;
    }>(
      `
      SELECT COUNT(*)::text AS total
      FROM inventory_transactions
      WHERE reference_type = 'order_item'
        AND reference_id = :orderItemId
        AND type = 'export'
      `,
      {
        replacements: {
          orderItemId: TEST_ORDER_ITEM_ID,
        },
        type: QueryTypes.SELECT,
        transaction,
      }
    );

    const exportCount = Number(exportTransactions[0].total);

    if (exportCount !== 0) {
      throw new Error(
        `FAIL: Phat hien ${exportCount} giao dich xuat kho.`
      );
    }

    console.log(
      "PASS: Khong tao giao dich xuat kho mot phan."
    );

    // 9. Rollback toàn bộ dữ liệu kiểm thử.
    await transaction.rollback();
    transaction = undefined;

    console.log("Da rollback transaction.");

    // 10. Kiểm tra tồn kho thực tế sau rollback.
    const stocksAfter = await sequelize.query<{
      ingredient_id: number;
      quantity: string;
    }>(
      `
      SELECT ingredient_id, quantity::text AS quantity
      FROM branch_inventory
      WHERE branch_id = 1
        AND ingredient_id IN (19, 20)
      ORDER BY ingredient_id
      `,
      {
        type: QueryTypes.SELECT,
      }
    );

    const shrimpAfter = Number(
      stocksAfter.find((item) => item.ingredient_id === 19)?.quantity
    );

    const flourAfter = Number(
      stocksAfter.find((item) => item.ingredient_id === 20)?.quantity
    );

    console.log("Ton kho thuc te sau rollback:");
    console.log("Tom:", shrimpAfter, "kg");
    console.log("Bot mi:", flourAfter, "kg");

    if (
      Math.abs(shrimpAfter - shrimpStock) > 0.000001 ||
      Math.abs(flourAfter - flourStock) > 0.000001
    ) {
      throw new Error(
        "FAIL: Ton kho thuc te thay doi sau rollback."
      );
    }

    console.log(
      "PASS: Ton kho cua ca hai nguyen lieu duoc khoi phuc."
    );

    console.log(
      "\nHOAN THANH: KIEM THU TINH TOAN VEN KHI XUAT KHO."
    );
  } catch (error: unknown) {
    console.error("TEST ERROR:", error);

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
