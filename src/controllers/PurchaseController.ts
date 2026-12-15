
import { Response } from "express";
import { Op, Transaction } from "sequelize";

import sequelize from "../config/db";
import Purchase from "../models/Purchase";
import PurchaseItem from "../models/PurchaseItem";
import Branch from "../models/Branch";
import Ingredient from "../models/Ingredient";
import BranchInventory from "../models/BranchInventory";
import InventoryTransaction from "../models/InventoryTransaction";
import StaffBranch from "../models/StaffBranch";

import { AuthRequest } from "../middlewares/auth.middleware";

/* =====================================================
   TYPES
===================================================== */

interface PurchaseItemInput {
  ingredient_id: number | string;
  quantity: number | string;
  unit: string;
  unit_price?: number | string;
}

interface PurchaseBody {
  branch_id?: number | string;
  supplier_name?: string | null;
  note?: string | null;
  items?: PurchaseItemInput[];
}

interface ValidatedPurchaseItem {
  ingredient_id: number;
  quantity: number;
  unit: string;
  unit_price: number;
  total_price: number;
}

/* =====================================================
   ROLE
===================================================== */

const MANAGE_ROLES = [
  "admin",
  "chain_manager",
  "branch_manager",
];

const VIEW_ROLES = [
  "admin",
  "chain_manager",
  "branch_manager",
  "waiter",
  "kitchen",
  "cashier",
];

const canManage = (req: AuthRequest): boolean => {
  return !!req.user &&
    MANAGE_ROLES.includes(req.user.role);
};

/* =====================================================
   BRANCH PERMISSION
===================================================== */

const canAccessBranch = async (
  req: AuthRequest,
  branchId: number,
  transaction?: Transaction
): Promise<boolean> => {
  if (!req.user) {
    return false;
  }

  const role = req.user.role;

  // Admin: toàn hệ thống.
  if (role === "admin") {
    return true;
  }

  // Chain Manager: chỉ chi nhánh được phân công
  // và đang hoạt động.
  if (role === "chain_manager") {
    const staffBranch = await StaffBranch.findOne({
      where: {
        user_id: req.user.id,
        branch_id: branchId,
        is_active: true,
      },
      ...(transaction ? { transaction } : {}),
    });

    return !!staffBranch;
  }

  // Các vai trò còn lại: chỉ chi nhánh được gán.
  const ownBranchId = Number(req.user.branchId);

  return (
    Number.isInteger(ownBranchId) &&
    ownBranchId > 0 &&
    ownBranchId === branchId
  );
};

/* =====================================================
   SAFE ROLLBACK
===================================================== */

const safeRollback = async (
  transaction: Transaction
): Promise<void> => {
  try {
    await transaction.rollback();
  } catch (error) {
    console.error("PURCHASE ROLLBACK ERROR:", error);
  }
};

/* =====================================================
   VALIDATE PURCHASE ITEMS
===================================================== */

const validatePurchaseItems = async (
  items: PurchaseItemInput[],
  transaction: Transaction
): Promise<{
  validatedItems?: ValidatedPurchaseItem[];
  totalAmount?: number;
  error?: {
    status: number;
    message: string;
  };
}> => {
  if (!Array.isArray(items) || items.length === 0) {
    return {
      error: {
        status: 400,
        message: "Phiếu nhập phải có ít nhất một nguyên liệu",
      },
    };
  }

  const validatedItems: ValidatedPurchaseItem[] = [];
  let totalAmount = 0;

  for (const item of items) {
    if (!item || typeof item !== "object") {
      return {
        error: {
          status: 400,
          message: "Thông tin nguyên liệu không hợp lệ",
        },
      };
    }

    const ingredientId = Number(item.ingredient_id);
    const quantity = Number(item.quantity);
    const unitPrice = Number(item.unit_price ?? 0);

    const unit =
      typeof item.unit === "string"
        ? item.unit.trim()
        : "";

    if (
      !Number.isInteger(ingredientId) ||
      ingredientId <= 0
    ) {
      return {
        error: {
          status: 400,
          message: "ingredient_id không hợp lệ",
        },
      };
    }

    if (
      !Number.isFinite(quantity) ||
      quantity <= 0
    ) {
      return {
        error: {
          status: 400,
          message: "quantity phải lớn hơn 0",
        },
      };
    }

    if (
      !Number.isFinite(unitPrice) ||
      unitPrice < 0
    ) {
      return {
        error: {
          status: 400,
          message: "unit_price không hợp lệ",
        },
      };
    }

    if (!unit) {
      return {
        error: {
          status: 400,
          message: "unit là bắt buộc",
        },
      };
    }

    const ingredient = await Ingredient.findByPk(
      ingredientId,
      { transaction }
    );

    if (!ingredient) {
      return {
        error: {
          status: 404,
          message: `Không tìm thấy nguyên liệu ID ${ingredientId}`,
        },
      };
    }

    if (ingredient.status !== "active") {
      return {
        error: {
          status: 400,
          message: `Nguyên liệu "${ingredient.name}" đang inactive`,
        },
      };
    }

    const totalPrice = quantity * unitPrice;

    if (!Number.isFinite(totalPrice)) {
      return {
        error: {
          status: 400,
          message: "Thành tiền không hợp lệ",
        },
      };
    }

    totalAmount += totalPrice;

    if (!Number.isFinite(totalAmount)) {
      return {
        error: {
          status: 400,
          message: "Tổng tiền phiếu nhập không hợp lệ",
        },
      };
    }

    validatedItems.push({
      ingredient_id: ingredientId,
      quantity,
      unit,
      unit_price: unitPrice,
      total_price: totalPrice,
    });
  }

  return {
    validatedItems,
    totalAmount,
  };
};

/* =====================================================
   GET ALL PURCHASES
   GET /api/purchases
===================================================== */

export const getAllPurchases = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    if (!VIEW_ROLES.includes(req.user.role)) {
      return res.status(403).json({
        message: "Bạn không có quyền xem phiếu nhập",
      });
    }

    const branchQuery = req.query.branch_id;

    const whereCondition: {
      branch_id?: number | {
        [Op.in]: number[];
      };
    } = {};

    let requestedBranchId: number | undefined;

    if (branchQuery !== undefined) {
      requestedBranchId = Number(branchQuery);

      if (
        !Number.isInteger(requestedBranchId) ||
        requestedBranchId <= 0
      ) {
        return res.status(400).json({
          message: "branch_id không hợp lệ",
        });
      }
    }

    const role = req.user.role;

    // ADMIN: xem toàn hệ thống.
    if (role === "admin") {
      if (requestedBranchId !== undefined) {
        whereCondition.branch_id = requestedBranchId;
      }
    }

    // CHAIN MANAGER: các chi nhánh được phân công.
    else if (role === "chain_manager") {
      const assignments = await StaffBranch.findAll({
        where: {
          user_id: req.user.id,
          is_active: true,
        },
        attributes: ["branch_id"],
      });

      const allowedBranchIds = [
        ...new Set(
          assignments.map((item) => Number(item.branch_id))
        ),
      ];

      if (requestedBranchId !== undefined) {
        if (!allowedBranchIds.includes(requestedBranchId)) {
          return res.status(403).json({
            message: "Bạn không có quyền xem phiếu nhập của chi nhánh này",
          });
        }

        whereCondition.branch_id = requestedBranchId;
      } else {
        whereCondition.branch_id = {
          [Op.in]: allowedBranchIds,
        };
      }
    }

    // BRANCH MANAGER, WAITER, KITCHEN, CASHIER.
    else {
      const ownBranchId = Number(req.user.branchId);

      if (
        !Number.isInteger(ownBranchId) ||
        ownBranchId <= 0
      ) {
        return res.status(403).json({
          message: "Tài khoản chưa được gán chi nhánh",
        });
      }

      if (
        requestedBranchId !== undefined &&
        requestedBranchId !== ownBranchId
      ) {
        return res.status(403).json({
          message: "Bạn không có quyền xem phiếu nhập của chi nhánh này",
        });
      }

      whereCondition.branch_id = ownBranchId;
    }

    const purchases = await Purchase.findAll({
      where: whereCondition,
      include: [
        {
          model: Branch,
          as: "branch",
        },
        {
          model: PurchaseItem,
          as: "items",
          include: [
            {
              model: Ingredient,
              as: "ingredient",
            },
          ],
        },
      ],
      order: [["id", "DESC"]],
    });

    return res.status(200).json(purchases);
  } catch (error) {
    console.error("GET PURCHASES ERROR:", error);

    return res.status(500).json({
      message: "Không thể lấy danh sách phiếu nhập",
    });
  }
};

/* =====================================================
   GET PURCHASE BY ID
   GET /api/purchases/:id
===================================================== */

export const getPurchaseById = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    if (!VIEW_ROLES.includes(req.user.role)) {
      return res.status(403).json({
        message: "Bạn không có quyền xem phiếu nhập",
      });
    }

    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({
        message: "Purchase id không hợp lệ",
      });
    }

    const purchase = await Purchase.findByPk(id, {
      include: [
        {
          model: Branch,
          as: "branch",
        },
        {
          model: PurchaseItem,
          as: "items",
          include: [
            {
              model: Ingredient,
              as: "ingredient",
            },
          ],
        },
      ],
    });

    if (!purchase) {
      return res.status(404).json({
        message: "Không tìm thấy phiếu nhập",
      });
    }

    const allowed = await canAccessBranch(
      req,
      purchase.branch_id
    );

    if (!allowed) {
      return res.status(403).json({
        message: "Bạn không có quyền xem phiếu nhập của chi nhánh này",
      });
    }

    return res.status(200).json(purchase);
  } catch (error) {
    console.error("GET PURCHASE BY ID ERROR:", error);

    return res.status(500).json({
      message: "Không thể lấy phiếu nhập",
    });
  }
};

/* =====================================================
   CREATE PURCHASE
   POST /api/purchases
===================================================== */

export const createPurchase = async (
  req: AuthRequest,
  res: Response
) => {
  if (!req.user) {
    return res.status(401).json({
      message: "Chưa đăng nhập",
    });
  }

  if (!canManage(req)) {
    return res.status(403).json({
      message: "Bạn không có quyền tạo phiếu nhập",
    });
  }

  const body = req.body as PurchaseBody;
  const branchId = Number(body.branch_id);

  if (
    !Number.isInteger(branchId) ||
    branchId <= 0
  ) {
    return res.status(400).json({
      message: "branch_id không hợp lệ",
    });
  }

  try {
    const allowed = await canAccessBranch(req, branchId);

    if (!allowed) {
      return res.status(403).json({
        message: "Bạn không có quyền thao tác tại chi nhánh này",
      });
    }

    const transaction = await sequelize.transaction();

    try {
      const branch = await Branch.findByPk(
        branchId,
        { transaction }
      );

      if (!branch) {
        await transaction.rollback();

        return res.status(404).json({
          message: "Không tìm thấy chi nhánh",
        });
      }

      const validation = await validatePurchaseItems(
        body.items as PurchaseItemInput[],
        transaction
      );

      if (validation.error) {
        await transaction.rollback();

        return res.status(validation.error.status).json({
          message: validation.error.message,
        });
      }

      const validatedItems = validation.validatedItems!;
      const totalAmount = validation.totalAmount!;

      if (
        body.supplier_name !== undefined &&
        body.supplier_name !== null &&
        typeof body.supplier_name !== "string"
      ) {
        await transaction.rollback();

        return res.status(400).json({
          message: "supplier_name không hợp lệ",
        });
      }

      if (
        body.note !== undefined &&
        body.note !== null &&
        typeof body.note !== "string"
      ) {
        await transaction.rollback();

        return res.status(400).json({
          message: "note không hợp lệ",
        });
      }

      const purchase = await Purchase.create(
        {
          branch_id: branchId,
          supplier_name: body.supplier_name?.trim() || null,
          total_amount: totalAmount,
          status: "draft",
          note: body.note?.trim() || null,
          created_by: req.user.id,
        },
        { transaction }
      );

      await PurchaseItem.bulkCreate(
        validatedItems.map((item) => ({
          purchase_id: purchase.id,
          ingredient_id: item.ingredient_id,
          quantity: item.quantity,
          unit: item.unit,
          unit_price: item.unit_price,
          total_price: item.total_price,
        })),
        { transaction }
      );

      await transaction.commit();

      const result = await Purchase.findByPk(purchase.id, {
        include: [
          {
            model: Branch,
            as: "branch",
          },
          {
            model: PurchaseItem,
            as: "items",
            include: [
              {
                model: Ingredient,
                as: "ingredient",
              },
            ],
          },
        ],
      });

      return res.status(201).json({
        message: "Tạo phiếu nhập thành công",
        data: result,
      });
    } catch (error) {
      await safeRollback(transaction);
      throw error;
    }
  } catch (error) {
    console.error("CREATE PURCHASE ERROR:", error);

    return res.status(500).json({
      message: "Không thể tạo phiếu nhập",
    });
  }
};

/* =====================================================
   UPDATE PURCHASE
   PUT /api/purchases/:id
===================================================== */

export const updatePurchase = async (
  req: AuthRequest,
  res: Response
) => {
  if (!req.user) {
    return res.status(401).json({
      message: "Chưa đăng nhập",
    });
  }

  if (!canManage(req)) {
    return res.status(403).json({
      message: "Bạn không có quyền sửa phiếu nhập",
    });
  }

  const id = Number(req.params.id);

  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({
      message: "Purchase id không hợp lệ",
    });
  }

  const body = req.body as PurchaseBody;

  const transaction = await sequelize.transaction();

  try {
    const purchase = await Purchase.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!purchase) {
      await transaction.rollback();

      return res.status(404).json({
        message: "Không tìm thấy phiếu nhập",
      });
    }

    const allowed = await canAccessBranch(
      req,
      purchase.branch_id,
      transaction
    );

    if (!allowed) {
      await transaction.rollback();

      return res.status(403).json({
        message: "Bạn không có quyền sửa phiếu nhập của chi nhánh này",
      });
    }

    if (purchase.status !== "draft") {
      await transaction.rollback();

      return res.status(400).json({
        message: "Chỉ có thể sửa phiếu nhập đang ở trạng thái draft",
      });
    }

    if (
      body.supplier_name !== undefined &&
      body.supplier_name !== null &&
      typeof body.supplier_name !== "string"
    ) {
      await transaction.rollback();

      return res.status(400).json({
        message: "supplier_name không hợp lệ",
      });
    }

    if (
      body.note !== undefined &&
      body.note !== null &&
      typeof body.note !== "string"
    ) {
      await transaction.rollback();

      return res.status(400).json({
        message: "note không hợp lệ",
      });
    }

    const validation = await validatePurchaseItems(
      body.items as PurchaseItemInput[],
      transaction
    );

    if (validation.error) {
      await transaction.rollback();

      return res.status(validation.error.status).json({
        message: validation.error.message,
      });
    }

    const validatedItems = validation.validatedItems!;
    const totalAmount = validation.totalAmount!;

    await purchase.update(
      {
        supplier_name:
          body.supplier_name !== undefined
            ? body.supplier_name?.trim() || null
            : purchase.supplier_name,

        note:
          body.note !== undefined
            ? body.note?.trim() || null
            : purchase.note,

        total_amount: totalAmount,
      },
      { transaction }
    );

    await PurchaseItem.destroy({
      where: {
        purchase_id: purchase.id,
      },
      transaction,
    });

    await PurchaseItem.bulkCreate(
      validatedItems.map((item) => ({
        purchase_id: purchase.id,
        ingredient_id: item.ingredient_id,
        quantity: item.quantity,
        unit: item.unit,
        unit_price: item.unit_price,
        total_price: item.total_price,
      })),
      { transaction }
    );

    await transaction.commit();

    const result = await Purchase.findByPk(purchase.id, {
      include: [
        {
          model: Branch,
          as: "branch",
        },
        {
          model: PurchaseItem,
          as: "items",
          include: [
            {
              model: Ingredient,
              as: "ingredient",
            },
          ],
        },
      ],
    });

    return res.status(200).json({
      message: "Cập nhật phiếu nhập thành công",
      data: result,
    });
  } catch (error) {
    await safeRollback(transaction);

    console.error("UPDATE PURCHASE ERROR:", error);

    return res.status(500).json({
      message: "Không thể cập nhật phiếu nhập",
    });
  }
};

/* =====================================================
   CONFIRM PURCHASE
   PATCH /api/purchases/:id/confirm
===================================================== */

export const confirmPurchase = async (
  req: AuthRequest,
  res: Response
) => {
  if (!req.user) {
    return res.status(401).json({
      message: "Chưa đăng nhập",
    });
  }

  if (!canManage(req)) {
    return res.status(403).json({
      message: "Bạn không có quyền xác nhận phiếu nhập",
    });
  }

  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({
      message: "Purchase id không hợp lệ",
    });
  }

  const transaction = await sequelize.transaction();

  try {
    const purchase = await Purchase.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!purchase) {
      await transaction.rollback();

      return res.status(404).json({
        message: "Không tìm thấy phiếu nhập",
      });
    }

    const allowed = await canAccessBranch(
      req,
      purchase.branch_id,
      transaction
    );

    if (!allowed) {
      await transaction.rollback();

      return res.status(403).json({
        message: "Bạn không có quyền xác nhận phiếu nhập của chi nhánh này",
      });
    }

    if (purchase.status !== "draft") {
      await transaction.rollback();

      return res.status(400).json({
        message: `Không thể xác nhận phiếu nhập đang ở trạng thái ${purchase.status}`,
      });
    }

    const items = await PurchaseItem.findAll({
      where: {
        purchase_id: purchase.id,
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (items.length === 0) {
      await transaction.rollback();

      return res.status(400).json({
        message: "Phiếu nhập chưa có nguyên liệu",
      });
    }

    for (const item of items) {
      const importQuantity = Number(item.quantity);

      if (
        !Number.isFinite(importQuantity) ||
        importQuantity <= 0
      ) {
        await transaction.rollback();

        return res.status(400).json({
          message: `Số lượng nhập của nguyên liệu ID ${item.ingredient_id} không hợp lệ`,
        });
      }

      const ingredient = await Ingredient.findByPk(
        item.ingredient_id,
        { transaction }
      );

      if (!ingredient) {
        await transaction.rollback();

        return res.status(404).json({
          message: `Không tìm thấy nguyên liệu ID ${item.ingredient_id}`,
        });
      }

      if (ingredient.status !== "active") {
        await transaction.rollback();

        return res.status(400).json({
          message: `Nguyên liệu "${ingredient.name}" đang inactive`,
        });
      }

      const inventory = await BranchInventory.findOne({
        where: {
          branch_id: purchase.branch_id,
          ingredient_id: item.ingredient_id,
        },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (inventory) {
        const currentQuantity = Number(inventory.quantity);

        if (!Number.isFinite(currentQuantity)) {
          await transaction.rollback();

          return res.status(400).json({
            message: `Tồn kho nguyên liệu ID ${item.ingredient_id} không hợp lệ`,
          });
        }

        await inventory.update(
          {
            quantity: currentQuantity + importQuantity,
          },
          { transaction }
        );
      } else {
        await BranchInventory.create(
          {
            branch_id: purchase.branch_id,
            ingredient_id: item.ingredient_id,
            quantity: importQuantity,
            minimum_stock: 0,
          },
          { transaction }
        );
      }

      await InventoryTransaction.create(
        {
          branch_id: purchase.branch_id,
          ingredient_id: item.ingredient_id,
          type: "import",
          quantity: importQuantity,
          unit: item.unit,
          reference_type: "purchase",
          reference_id: purchase.id,
          note: `Nhập kho từ phiếu nhập #${purchase.id}`,
          created_by: req.user.id,
        },
        { transaction }
      );
    }

    await purchase.update(
      {
        status: "confirmed",
      },
      { transaction }
    );

    await transaction.commit();

    return res.status(200).json({
      message: "Xác nhận phiếu nhập và cập nhật tồn kho thành công",
    });
  } catch (error) {
    await safeRollback(transaction);

    console.error("CONFIRM PURCHASE ERROR:", error);

    return res.status(500).json({
      message: "Không thể xác nhận phiếu nhập",
    });
  }
};

/* =====================================================
   CANCEL PURCHASE
   PATCH /api/purchases/:id/cancel
===================================================== */

export const cancelPurchase = async (
  req: AuthRequest,
  res: Response
) => {
  if (!req.user) {
    return res.status(401).json({
      message: "Chưa đăng nhập",
    });
  }

  if (!canManage(req)) {
    return res.status(403).json({
      message: "Bạn không có quyền hủy phiếu nhập",
    });
  }

  const id = Number(req.params.id);

  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({
      message: "Purchase id không hợp lệ",
    });
  }

  const transaction = await sequelize.transaction();

  try {
    const purchase = await Purchase.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!purchase) {
      await transaction.rollback();

      return res.status(404).json({
        message: "Không tìm thấy phiếu nhập",
      });
    }

    const allowed = await canAccessBranch(
      req,
      purchase.branch_id,
      transaction
    );

    if (!allowed) {
      await transaction.rollback();

      return res.status(403).json({
        message: "Bạn không có quyền hủy phiếu nhập của chi nhánh này",
      });
    }

    if (purchase.status !== "draft") {
      await transaction.rollback();

      return res.status(400).json({
        message: "Chỉ có thể hủy phiếu nhập đang ở trạng thái draft",
      });
    }

    await purchase.update(
      {
        status: "cancelled",
      },
      { transaction }
    );

    await transaction.commit();

    return res.status(200).json({
      message: "Hủy phiếu nhập thành công",
    });
  } catch (error) {
    await safeRollback(transaction);

    console.error("CANCEL PURCHASE ERROR:", error);

    return res.status(500).json({
      message: "Không thể hủy phiếu nhập",
    });
  }
};
