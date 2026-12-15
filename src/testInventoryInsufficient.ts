
import sequelize from "./config/db";
import BranchInventory from "./models/BranchInventory";
import InventoryTransaction from "./models/InventoryTransaction";
import {
  consumeInventoryForOrderItem,
  InventoryConsumptionError,
} from "./services/InventoryConsumptionService";

const main = async (): Promise<void> => {
  const transaction = await sequelize.transaction();

  try {
    // Kiểm tra OrderItem 51 chưa từng xuất kho.
    const existingExport = await InventoryTransaction.findOne({
      where: {
        reference_type: "order_item",
        reference_id: 51,
        type: "export",
      },
      transaction,
    });

    if (existingExport) {
      throw new Error(
        "OrderItem 51 da co lich su xuat kho. Dung kiem thu."
      );
    }

    // Lấy tồn kho Tôm tại chi nhánh 1.
    const shrimpInventory = await BranchInventory.findOne({
      where: {
        branch_id: 1,
        ingredient_id: 19,
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!shrimpInventory) {
      throw new Error("Khong tim thay ton kho Tom.");
    }

    const originalQuantity = Number(shrimpInventory.quantity);

    console.log("Ton kho Tom ban dau:", originalQuantity);

    // Giả lập kho chỉ còn 0.5 kg Tôm.
    await shrimpInventory.update(
      { quantity: 0.5 },
      { transaction }
    );

    console.log("Da gia lap ton kho Tom: 0.5 kg");

    try {
      await consumeInventoryForOrderItem(
        {
          orderItemId: 51,
          orderId: 29,
          branchId: 1,
          menuItemId: 144,
          orderItemQuantity: 1,
          createdBy: 1,
        },
        transaction
      );

      console.error(
        "FAIL: Service van cho phep xuat kho khi khong du nguyen lieu."
      );
      process.exitCode = 1;
    } catch (error: unknown) {
      if (
        error instanceof InventoryConsumptionError &&
        error.message.includes("không đủ tồn kho")
      ) {
        console.log(
          "PASS: Service da chan xuat kho khi khong du nguyen lieu."
        );
        console.log(error.message);
      } else {
        console.error("FAIL: Loi khong mong doi:", error);
        process.exitCode = 1;
      }
    }
  } catch (error: unknown) {
    console.error("FAIL:", error);
    process.exitCode = 1;
  } finally {
    // Khôi phục dữ liệu bằng rollback.
    await transaction.rollback();
    await sequelize.close();

    console.log("Da rollback transaction.");
  }
};

void main();
