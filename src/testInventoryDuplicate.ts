
import sequelize from "./config/db";
import {
  consumeInventoryForOrderItem,
  InventoryConsumptionError,
} from "./services/InventoryConsumptionService";

const main = async (): Promise<void> => {
  const transaction = await sequelize.transaction();

  try {
    await consumeInventoryForOrderItem(
      {
        orderItemId: 81,
        orderId: 50,
        branchId: 1,
        menuItemId: 144,
        orderItemQuantity: 1,
        createdBy: 1,
      },
      transaction
    );

    console.error(
      "FAIL: Service khong chan xuat kho lan thu hai."
    );
    process.exitCode = 1;
  } catch (error: unknown) {
    if (
      error instanceof InventoryConsumptionError &&
      error.message ===
        "Món ăn này đã được xuất kho trước đó."
    ) {
      console.log(
        "PASS: Service da chan xuat kho trung lap."
      );
      console.log(error.message);
    } else {
      console.error("FAIL: Loi khong mong doi:", error);
      process.exitCode = 1;
    }
  } finally {
    await transaction.rollback();
    await sequelize.close();
  }
};

void main();
