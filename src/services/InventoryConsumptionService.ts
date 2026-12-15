
import {
  Op,
  Transaction,
  UniqueConstraintError,
} from "sequelize";

import RecipeItem from "../models/RecipeItem";
import Ingredient from "../models/Ingredient";
import BranchInventory from "../models/BranchInventory";
import MenuItem from "../models/Menu";
import InventoryTransaction from "../models/InventoryTransaction";

interface ConsumeOrderItemParams {
  orderItemId: number;
  orderId: number;
  branchId: number;
  menuItemId: number;
  orderItemQuantity: number;
  createdBy: number;
}

interface IngredientRequirement {
  ingredientId: number;
  quantity: number;
  unit: string;
}

interface InventoryRequirement {
  inventory: BranchInventory;
  ingredientId: number;
  quantity: number;
  unit: string;
}

interface ExportedIngredient {
  ingredientId: number;
  quantity: number;
  unit: string;
  remainingQuantity: number;
}

export class InventoryConsumptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InventoryConsumptionError";
  }
}

/**
 * Chuẩn hóa đơn vị để so sánh.
 */
const normalizeUnit = (unit: string): string => {
  const normalized = unit.trim().toLocaleLowerCase("vi-VN");

  const aliases: Record<string, string> = {
    l: "lít",
    lit: "lít",
    liter: "lít",
    litre: "lít",
  };

  return aliases[normalized] ?? normalized;
};

/**
 * Chuyển đổi đơn vị công thức sang đơn vị nguyên liệu.
 *
 * Hỗ trợ:
 * g <-> kg
 * ml <-> lít
 *
 * Các đơn vị khác phải trùng nhau.
 */
const convertToIngredientUnit = (
  quantity: number,
  recipeUnit: string,
  ingredientUnit: string
): number => {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new InventoryConsumptionError(
      "Định lượng nguyên liệu trong công thức không hợp lệ."
    );
  }

  const from = normalizeUnit(recipeUnit);
  const to = normalizeUnit(ingredientUnit);

  if (!from || !to) {
    throw new InventoryConsumptionError(
      "Đơn vị nguyên liệu không được để trống."
    );
  }

  if (from === to) {
    return quantity;
  }

  if (from === "g" && to === "kg") {
    return quantity / 1000;
  }

  if (from === "kg" && to === "g") {
    return quantity * 1000;
  }

  if (from === "ml" && to === "lít") {
    return quantity / 1000;
  }

  if (from === "lít" && to === "ml") {
    return quantity * 1000;
  }

  throw new InventoryConsumptionError(
    `Không thể chuyển đổi đơn vị "${recipeUnit}" sang "${ingredientUnit}".`
  );
};

/**
 * Làm tròn lên theo độ chính xác DECIMAL(12,3).
 *
 * Ví dụ:
 * 0.0004 -> 0.001
 * 1.2341 -> 1.235
 * 1.2340 -> 1.234
 */
const roundQuantityForDatabase = (quantity: number): number => {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new InventoryConsumptionError(
      "Số lượng nguyên liệu cần xuất không hợp lệ."
    );
  }

  return Math.ceil(quantity * 1000 - 1e-9) / 1000;
};

/**
 * Kiểm tra ID hợp lệ.
 */
const validatePositiveInteger = (
  value: number,
  fieldName: string
): void => {
  if (!Number.isInteger(value) || value <= 0) {
    throw new InventoryConsumptionError(
      `${fieldName} không hợp lệ.`
    );
  }
};

/**
 * Xuất nguyên liệu khỏi kho khi món ăn chuyển sang trạng thái served.
 *
 * Hàm này phải được gọi bên trong transaction của OrderItemController.
 */
export const consumeInventoryForOrderItem = async (
  params: ConsumeOrderItemParams,
  transaction: Transaction
): Promise<ExportedIngredient[]> => {
  const {
    orderItemId,
    orderId,
    branchId,
    menuItemId,
    orderItemQuantity,
    createdBy,
  } = params;

  // --------------------------------------------------
  // 1. VALIDATE INPUT
  // --------------------------------------------------

  validatePositiveInteger(orderItemId, "Order item ID");
  validatePositiveInteger(orderId, "Order ID");
  validatePositiveInteger(branchId, "Branch ID");
  validatePositiveInteger(menuItemId, "Menu item ID");
  validatePositiveInteger(createdBy, "Created by");

  if (
    !Number.isFinite(orderItemQuantity) ||
    orderItemQuantity <= 0
  ) {
    throw new InventoryConsumptionError(
      "Số lượng món ăn không hợp lệ."
    );
  }

  // --------------------------------------------------
  // 2. CHECK PREVIOUS EXPORT TRANSACTION
  // --------------------------------------------------

  const existingExport = await InventoryTransaction.findOne({
    where: {
      reference_type: "order_item",
      reference_id: orderItemId,
      type: "export",
    },
    transaction,
  });

  if (existingExport) {
    throw new InventoryConsumptionError(
      "Món ăn này đã được xuất kho trước đó."
    );
  }

  // --------------------------------------------------
  // 3. GET MENU ITEM AND CALCULATION TYPE
  // --------------------------------------------------

  const menuItem = await MenuItem.findByPk(menuItemId, {
    transaction,
  });

  if (!menuItem) {
    throw new InventoryConsumptionError(
      "Không tìm thấy món ăn."
    );
  }

  const calculationType = menuItem.recipe_calculation_type;
  const batchYield = Number(menuItem.batch_yield);

  if (
    calculationType !== "per_serving" &&
    calculationType !== "per_batch"
  ) {
    throw new InventoryConsumptionError(
      "Loại định mức nguyên liệu của món ăn không hợp lệ."
    );
  }

  if (
    calculationType === "per_batch" &&
    (!Number.isFinite(batchYield) || batchYield <= 0)
  ) {
    throw new InventoryConsumptionError(
      "Số lượng thành phẩm của một mẻ phải lớn hơn 0."
    );
  }

  // per_serving:
  // Định mức nguyên liệu tính cho một suất ăn.
  //
  // per_batch:
  // Định mức nguyên liệu tính cho một mẻ sản xuất.
  //
  // Giả định sản xuất theo tỷ lệ, không làm tròn nguyên mẻ.

  const productionFactor =
    calculationType === "per_batch"
      ? orderItemQuantity / batchYield
      : orderItemQuantity;

  // --------------------------------------------------
  // 4. GET RECIPE ITEMS
  // --------------------------------------------------

  const recipeItems = await RecipeItem.findAll({
    where: {
      menu_item_id: menuItemId,
    },
    transaction,
  });

  if (recipeItems.length === 0) {
    throw new InventoryConsumptionError(
      "Món ăn chưa được thiết lập công thức nguyên liệu."
    );
  }

  // --------------------------------------------------
  // 5. GET INGREDIENT INFORMATION
  // --------------------------------------------------

  const ingredientIds = [
    ...new Set(recipeItems.map((item) => item.ingredient_id)),
  ];

  const ingredients = await Ingredient.findAll({
    where: {
      id: {
        [Op.in]: ingredientIds,
      },
    },
    transaction,
  });

  const ingredientMap = new Map(
    ingredients.map((ingredient) => [
      ingredient.id,
      ingredient,
    ])
  );

  // --------------------------------------------------
  // 6. CALCULATE AND GROUP INGREDIENT REQUIREMENTS
  // --------------------------------------------------

  const requirementMap = new Map<
    number,
    IngredientRequirement
  >();

  for (const recipeItem of recipeItems) {
    const ingredient = ingredientMap.get(
      recipeItem.ingredient_id
    );

    if (!ingredient) {
      throw new InventoryConsumptionError(
        `Không tìm thấy nguyên liệu ID ${recipeItem.ingredient_id}.`
      );
    }

    if (ingredient.status !== "active") {
      throw new InventoryConsumptionError(
        `Nguyên liệu "${ingredient.name}" hiện không hoạt động.`
      );
    }

    const recipeQuantity = Number(recipeItem.quantity);

    if (
      !Number.isFinite(recipeQuantity) ||
      recipeQuantity <= 0
    ) {
      throw new InventoryConsumptionError(
        `Định lượng nguyên liệu "${ingredient.name}" không hợp lệ.`
      );
    }

    const convertedQuantity = convertToIngredientUnit(
      recipeQuantity,
      recipeItem.unit,
      ingredient.unit
    );

    const requiredQuantity =
      convertedQuantity * productionFactor;

    if (
      !Number.isFinite(requiredQuantity) ||
      requiredQuantity <= 0
    ) {
      throw new InventoryConsumptionError(
        `Số lượng nguyên liệu "${ingredient.name}" cần xuất không hợp lệ.`
      );
    }

    const existingRequirement = requirementMap.get(
      ingredient.id
    );

    if (existingRequirement) {
      if (
        normalizeUnit(existingRequirement.unit) !==
        normalizeUnit(ingredient.unit)
      ) {
        throw new InventoryConsumptionError(
          `Đơn vị nguyên liệu "${ingredient.name}" không thống nhất.`
        );
      }

      existingRequirement.quantity += requiredQuantity;
    } else {
      requirementMap.set(ingredient.id, {
        ingredientId: ingredient.id,
        quantity: requiredQuantity,
        unit: ingredient.unit,
      });
    }
  }

  // Làm tròn sau khi đã gom tất cả dòng công thức
  // sử dụng cùng một nguyên liệu.

  const ingredientRequirements = Array.from(
    requirementMap.values()
  ).map((requirement) => ({
    ...requirement,
    quantity: roundQuantityForDatabase(
      requirement.quantity
    ),
  }));

  // --------------------------------------------------
  // 7. LOCK BRANCH INVENTORY ROWS
  // --------------------------------------------------

  const inventoryRows = await BranchInventory.findAll({
    where: {
      branch_id: branchId,
      ingredient_id: {
        [Op.in]: ingredientIds,
      },
    },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });

  const inventoryMap = new Map(
    inventoryRows.map((inventory) => [
      inventory.ingredient_id,
      inventory,
    ])
  );

  const inventoryRequirements: InventoryRequirement[] = [];

  // --------------------------------------------------
  // 8. CHECK ALL INVENTORY BEFORE UPDATING
  // --------------------------------------------------

  for (const requirement of ingredientRequirements) {
    const inventory = inventoryMap.get(
      requirement.ingredientId
    );

    const ingredient = ingredientMap.get(
      requirement.ingredientId
    );

    if (!inventory || !ingredient) {
      throw new InventoryConsumptionError(
        `Chi nhánh chưa thiết lập tồn kho cho nguyên liệu "${ingredient?.name ?? requirement.ingredientId}".`
      );
    }

    const currentQuantity = Number(inventory.quantity);

    if (
      !Number.isFinite(currentQuantity) ||
      currentQuantity < 0
    ) {
      throw new InventoryConsumptionError(
        `Số lượng tồn kho của "${ingredient.name}" không hợp lệ.`
      );
    }

    if (
      currentQuantity + 1e-9 <
      requirement.quantity
    ) {
      throw new InventoryConsumptionError(
        `Nguyên liệu "${ingredient.name}" không đủ tồn kho. Hiện có ${currentQuantity} ${ingredient.unit}, cần ${requirement.quantity} ${ingredient.unit}.`
      );
    }

    inventoryRequirements.push({
      inventory,
      ingredientId: requirement.ingredientId,
      quantity: requirement.quantity,
      unit: requirement.unit,
    });
  }

  // --------------------------------------------------
  // 9. UPDATE INVENTORY AND CREATE EXPORT TRANSACTIONS
  // --------------------------------------------------

  const exportedItems: ExportedIngredient[] = [];

  for (const item of inventoryRequirements) {
    const currentQuantity = Number(
      item.inventory.quantity
    );

    const remainingQuantity = Number(
      (currentQuantity - item.quantity).toFixed(3)
    );

    if (remainingQuantity < 0) {
      throw new InventoryConsumptionError(
        "Tồn kho không đủ để thực hiện xuất nguyên liệu."
      );
    }

    // Update branch inventory.
    await item.inventory.update(
      {
        quantity: remainingQuantity,
      },
      {
        transaction,
      }
    );

    // Create inventory export transaction.
    try {
      await InventoryTransaction.create(
        {
          branch_id: branchId,
          ingredient_id: item.ingredientId,
          type: "export",
          quantity: -item.quantity,
          unit: item.unit,
          reference_type: "order_item",
          reference_id: orderItemId,
          note: `Xuất nguyên liệu cho món ăn trong đơn hàng #${orderId}`,
          created_by: createdBy,
        },
        {
          transaction,
        }
      );
    } catch (error: unknown) {
      if (error instanceof UniqueConstraintError) {
        throw new InventoryConsumptionError(
          "Nguyên liệu của món ăn đã được xuất kho trước đó. Không thể xuất trùng."
        );
      }

      throw error;
    }

    exportedItems.push({
      ingredientId: item.ingredientId,
      quantity: item.quantity,
      unit: item.unit,
      remainingQuantity,
    });
  }

  // --------------------------------------------------
  // 10. RETURN EXPORT RESULT
  // --------------------------------------------------

  return exportedItems;
};
