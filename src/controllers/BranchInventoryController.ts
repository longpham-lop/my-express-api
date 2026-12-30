
import { Response } from "express";
import { Op, UniqueConstraintError } from "sequelize";

import BranchInventory from "../models/BranchInventory";
import Branch from "../models/Branch";
import Ingredient from "../models/Ingredient";
import StaffBranch from "../models/StaffBranch";
import InventoryTransaction from "../models/InventoryTransaction";

import type { AuthRequest } from "../middlewares/auth.middleware";
import sequelize from "../config/db";

const MANAGE_ROLES = [
  "admin",
  "chain_manager",
  "branch_manager",
];

const isPositiveInteger = (value: number): boolean =>
  Number.isSafeInteger(value) && value > 0;

const isValidQuantity = (value: number): boolean =>
  Number.isFinite(value) && value >= 0;

/**
 * Kiểm tra quyền truy cập một chi nhánh.
 *
 * Admin: toàn hệ thống.
 * Chain Manager: chỉ chi nhánh được phân công và đang hoạt động.
 * Branch Manager / Waiter / Kitchen: chỉ chi nhánh của mình.
 */
const canAccessBranch = async (
  req: AuthRequest,
  branchId: number
): Promise<boolean> => {
  if (!req.user) return false;

  const {
    id: userId,
    role,
    branchId: userBranchId,
  } = req.user;

  if (role === "admin") {
    return true;
  }

  if (role === "chain_manager") {
    const assignment = await StaffBranch.findOne({
      where: {
        user_id: userId,
        branch_id: branchId,
        is_active: true,
      },
      attributes: ["id"],
    });

    return Boolean(assignment);
  }

  if (
    role === "branch_manager" ||
    role === "waiter" ||
    role === "kitchen"
  ) {
    return (
      userBranchId !== null &&
      userBranchId !== undefined &&
      Number(userBranchId) === branchId
    );
  }

  return false;
};

/* =========================================================
   GET ALL INVENTORY
========================================================= */

export const getAllInventory = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    const { role, id: userId, branchId } = req.user;

    const where: {
      branch_id?: number | {
        [Op.in]: number[];
      };
    } = {};

    // Admin: xem toàn hệ thống hoặc lọc theo chi nhánh.
    if (role === "admin") {
      if (req.query.branch_id !== undefined) {
        const requestedBranch = req.query.branch_id;

        if (
          typeof requestedBranch !== "string" ||
          !/^[1-9]\d*$/.test(requestedBranch)
        ) {
          return res.status(400).json({
            message: "branch_id không hợp lệ",
          });
        }

        const requestedBranchId = Number(requestedBranch);

        if (!isPositiveInteger(requestedBranchId)) {
          return res.status(400).json({
            message: "branch_id không hợp lệ",
          });
        }

        where.branch_id = requestedBranchId;
      }
    }

    // Chain Manager: chỉ xem các chi nhánh được phân công
    // và đang hoạt động.
    else if (role === "chain_manager") {
      const assignments = await StaffBranch.findAll({
        where: {
          user_id: userId,
          is_active: true,
        },
        attributes: ["branch_id"],
      });

      const assignedBranchIds = [
        ...new Set(
          assignments.map((item) => Number(item.branch_id))
        ),
      ];

      if (req.query.branch_id !== undefined) {
        const requestedBranch = req.query.branch_id;

        if (
          typeof requestedBranch !== "string" ||
          !/^[1-9]\d*$/.test(requestedBranch)
        ) {
          return res.status(400).json({
            message: "branch_id không hợp lệ",
          });
        }

        const requestedBranchId = Number(requestedBranch);

        if (!isPositiveInteger(requestedBranchId)) {
          return res.status(400).json({
            message: "branch_id không hợp lệ",
          });
        }

        if (!assignedBranchIds.includes(requestedBranchId)) {
          return res.status(403).json({
            message: "Bạn không có quyền xem tồn kho của chi nhánh này",
          });
        }

        where.branch_id = requestedBranchId;
      } else {
        if (assignedBranchIds.length === 0) {
          return res.status(200).json([]);
        }

        where.branch_id = {
          [Op.in]: assignedBranchIds,
        };
      }
    }

    // Branch Manager / Waiter / Kitchen:
    // chỉ xem kho của chi nhánh được gán.
    else if (
      role === "branch_manager" ||
      role === "waiter" ||
      role === "kitchen"
    ) {
      if (
        branchId === null ||
        branchId === undefined
      ) {
        return res.status(403).json({
          message: "Tài khoản chưa được gán chi nhánh",
        });
      }

      if (req.query.branch_id !== undefined) {
        const requestedBranch = req.query.branch_id;

        if (
          typeof requestedBranch !== "string" ||
          !/^[1-9]\d*$/.test(requestedBranch)
        ) {
          return res.status(400).json({
            message: "branch_id không hợp lệ",
          });
        }

        if (Number(requestedBranch) !== Number(branchId)) {
          return res.status(403).json({
            message: "Bạn không có quyền xem tồn kho của chi nhánh này",
          });
        }
      }

      where.branch_id = Number(branchId);
    } else {
      return res.status(403).json({
        message: "Bạn không có quyền xem tồn kho",
      });
    }

    const inventory = await BranchInventory.findAll({
      where,
      include: [
        {
          model: Branch,
          as: "branch",
          attributes: [
            "id",
            "name",
            "code",
            "address",
          ],
        },
        {
          model: Ingredient,
          as: "ingredient",
          attributes: [
            "id",
            "name",
            "unit",
            "category",
            "minimum_stock",
            "status",
          ],
        },
      ],
      order: [["id", "ASC"]],
    });

    return res.status(200).json(inventory);
  } catch (error) {
    console.error("GET ALL INVENTORY ERROR:", error);

    return res.status(500).json({
      message: "Không thể lấy danh sách tồn kho",
    });
  }
};

/* =========================================================
   GET INVENTORY BY ID
========================================================= */

export const getInventoryById = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    const id = Number(req.params.id);

    if (!isPositiveInteger(id)) {
      return res.status(400).json({
        message: "ID tồn kho không hợp lệ",
      });
    }

    const inventory = await BranchInventory.findByPk(id, {
      include: [
        {
          model: Branch,
          as: "branch",
          attributes: [
            "id",
            "name",
            "code",
            "address",
          ],
        },
        {
          model: Ingredient,
          as: "ingredient",
          attributes: [
            "id",
            "name",
            "unit",
            "category",
            "minimum_stock",
            "status",
          ],
        },
      ],
    });

    if (!inventory) {
      return res.status(404).json({
        message: "Không tìm thấy tồn kho",
      });
    }

    const allowed = await canAccessBranch(
      req,
      inventory.branch_id
    );

    if (!allowed) {
      return res.status(403).json({
        message: "Bạn không có quyền xem tồn kho của chi nhánh này",
      });
    }

    return res.status(200).json(inventory);
  } catch (error) {
    console.error("GET INVENTORY BY ID ERROR:", error);

    return res.status(500).json({
      message: "Không thể lấy thông tin tồn kho",
    });
  }
};

/* =========================================================
   CREATE INVENTORY
========================================================= */

export const createInventory = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    if (!MANAGE_ROLES.includes(req.user.role)) {
      return res.status(403).json({
        message: "Bạn không có quyền tạo tồn kho",
      });
    }

    const {
      branch_id,
      ingredient_id,
      quantity,
      minimum_stock,
    } = req.body;

    const branchId = Number(branch_id);
    const ingredientId = Number(ingredient_id);
    const stockQuantity = Number(quantity);
    const minimumStock = Number(minimum_stock ?? 0);

    if (!isPositiveInteger(branchId)) {
      return res.status(400).json({
        message: "branch_id không hợp lệ",
      });
    }

    if (!isPositiveInteger(ingredientId)) {
      return res.status(400).json({
        message: "ingredient_id không hợp lệ",
      });
    }

    if (!isValidQuantity(stockQuantity)) {
      return res.status(400).json({
        message: "quantity phải lớn hơn hoặc bằng 0",
      });
    }

    if (!isValidQuantity(minimumStock)) {
      return res.status(400).json({
        message: "minimum_stock không hợp lệ",
      });
    }

    // Kiểm tra quyền trước khi truy cập dữ liệu chi nhánh.
    const allowed = await canAccessBranch(req, branchId);

    if (!allowed) {
      return res.status(403).json({
        message: "Bạn không có quyền thao tác chi nhánh này",
      });
    }

    const branch = await Branch.findByPk(branchId);

    if (!branch) {
      return res.status(404).json({
        message: "Không tìm thấy chi nhánh",
      });
    }

    const ingredient = await Ingredient.findByPk(ingredientId);

    if (!ingredient) {
      return res.status(404).json({
        message: "Không tìm thấy nguyên liệu",
      });
    }

    if (ingredient.status !== "active") {
      return res.status(400).json({
        message: "Nguyên liệu đang không hoạt động",
      });
    }

    const inventory = await sequelize.transaction(
      async (transaction) => {
        const existing = await BranchInventory.findOne({
          where: {
            branch_id: branchId,
            ingredient_id: ingredientId,
          },
          transaction,
        });

        if (existing) {
          throw new Error("INVENTORY_ALREADY_EXISTS");
        }

        const createdInventory = await BranchInventory.create(
          {
            branch_id: branchId,
            ingredient_id: ingredientId,
            quantity: stockQuantity,
            minimum_stock: minimumStock,
          },
          { transaction }
        );

        if (stockQuantity > 0) {
          await InventoryTransaction.create(
            {
              branch_id: branchId,
              ingredient_id: ingredientId,
              type: "adjustment",
              quantity: stockQuantity,
              unit: ingredient.unit,
              reference_type: "initial_stock",
              reference_id: null,
              note: "Ghi nhận số lượng tồn kho ban đầu",
              created_by: req.user!.id,
            },
            { transaction }
          );
        }

        return createdInventory;
      }
    );

    return res.status(201).json({
      message: "Tạo tồn kho thành công",
      data: inventory,
    });
  } catch (error) {
    if (
      error instanceof UniqueConstraintError ||
      (
        error instanceof Error &&
        error.message === "INVENTORY_ALREADY_EXISTS"
      )
    ) {
      return res.status(409).json({
        message: "Nguyên liệu này đã có tồn kho tại chi nhánh",
      });
    }

    console.error("CREATE INVENTORY ERROR:", error);

    return res.status(500).json({
      message: "Không thể tạo tồn kho",
    });
  }
};

/* =========================================================
   UPDATE INVENTORY
========================================================= */

export const updateInventory = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    if (!MANAGE_ROLES.includes(req.user.role)) {
      return res.status(403).json({
        message: "Bạn không có quyền cập nhật tồn kho",
      });
    }

    const id = Number(req.params.id);

    if (!isPositiveInteger(id)) {
      return res.status(400).json({
        message: "ID tồn kho không hợp lệ",
      });
    }

    const { quantity, minimum_stock } = req.body;

    if (quantity !== undefined) {
      return res.status(400).json({
        message:
          "Không được cập nhật quantity trực tiếp. Hãy sử dụng chức năng điều chỉnh tồn kho.",
      });
    }

    if (minimum_stock === undefined) {
      return res.status(400).json({
        message: "Không có dữ liệu cần cập nhật",
      });
    }

    const newMinimumStock = Number(minimum_stock);

    if (!isValidQuantity(newMinimumStock)) {
      return res.status(400).json({
        message: "minimum_stock không hợp lệ",
      });
    }

    const result = await sequelize.transaction(
      async (transaction) => {
        const currentInventory = await BranchInventory.findByPk(id, {
          transaction,
          lock: transaction.LOCK.UPDATE,
        });

        if (!currentInventory) {
          return "NOT_FOUND" as const;
        }

        const allowed = await canAccessBranch(
          req,
          currentInventory.branch_id
        );

        if (!allowed) {
          return "FORBIDDEN" as const;
        }

        await currentInventory.update(
          {
            minimum_stock: newMinimumStock,
          },
          { transaction }
        );

        return "UPDATED" as const;
      }
    );

    if (result === "NOT_FOUND") {
      return res.status(404).json({
        message: "Không tìm thấy tồn kho",
      });
    }

    if (result === "FORBIDDEN") {
      return res.status(403).json({
        message: "Bạn không có quyền cập nhật tồn kho này",
      });
    }

    const updatedInventory = await BranchInventory.findByPk(id);

    return res.status(200).json({
      message: "Cập nhật tồn kho thành công",
      data: updatedInventory,
    });
  } catch (error) {
    console.error("UPDATE INVENTORY ERROR:", error);

    return res.status(500).json({
      message: "Không thể cập nhật tồn kho",
    });
  }
};

/* =========================================================
   DELETE INVENTORY
========================================================= */

export const deleteInventory = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    if (!MANAGE_ROLES.includes(req.user.role)) {
      return res.status(403).json({
        message: "Bạn không có quyền xóa tồn kho",
      });
    }

    const id = Number(req.params.id);

    if (!isPositiveInteger(id)) {
      return res.status(400).json({
        message: "ID tồn kho không hợp lệ",
      });
    }

    const result = await sequelize.transaction(
      async (transaction) => {
        const inventory = await BranchInventory.findByPk(id, {
          transaction,
          lock: transaction.LOCK.UPDATE,
        });

        if (!inventory) {
          return "NOT_FOUND" as const;
        }

        const allowed = await canAccessBranch(
          req,
          inventory.branch_id
        );

        if (!allowed) {
          return "FORBIDDEN" as const;
        }

        if (Number(inventory.quantity) > 0) {
          return "HAS_STOCK" as const;
        }

        const transactionCount = await InventoryTransaction.count({
          where: {
            branch_id: inventory.branch_id,
            ingredient_id: inventory.ingredient_id,
          },
          transaction,
        });

        if (transactionCount > 0) {
          return "HAS_HISTORY" as const;
        }

        await inventory.destroy({ transaction });

        return "DELETED" as const;
      }
    );

    switch (result) {
      case "NOT_FOUND":
        return res.status(404).json({
          message: "Không tìm thấy tồn kho",
        });

      case "FORBIDDEN":
        return res.status(403).json({
          message: "Bạn không có quyền xóa tồn kho này",
        });

      case "HAS_STOCK":
        return res.status(409).json({
          message:
            "Không thể xóa tồn kho còn số lượng. Hãy điều chỉnh tồn kho về 0 trước.",
        });

      case "HAS_HISTORY":
        return res.status(409).json({
          message:
            "Không thể xóa tồn kho đã có lịch sử giao dịch. Hãy giữ lại bản ghi để đối soát.",
        });

      case "DELETED":
        return res.status(200).json({
          message: "Xóa tồn kho thành công",
        });
    }
  } catch (error) {
    console.error("DELETE INVENTORY ERROR:", error);

    return res.status(500).json({
      message: "Không thể xóa tồn kho",
    });
  }
};


/* =========================================================
   VERIFY PHYSICAL INVENTORY
========================================================= */

export const verifyInventory = async (
  req: AuthRequest,
  res: Response
) => {
  if (!req.user) {
    return res.status(401).json({
      message: "Chưa đăng nhập",
    });
  }

  if (!MANAGE_ROLES.includes(req.user.role)) {
    return res.status(403).json({
      message: "Bạn không có quyền kiểm kê tồn kho",
    });
  }

  const branchId = Number(req.body.branch_id);
  const ingredientId = Number(req.body.ingredient_id);
  const actualQuantity = Number(req.body.actual_quantity);

  const note =
    typeof req.body.note === "string"
      ? req.body.note.trim()
      : "";

  if (!isPositiveInteger(branchId)) {
    return res.status(400).json({
      message: "branch_id không hợp lệ",
    });
  }

  if (!isPositiveInteger(ingredientId)) {
    return res.status(400).json({
      message: "ingredient_id không hợp lệ",
    });
  }

  if (!isValidQuantity(actualQuantity)) {
    return res.status(400).json({
      message: "actual_quantity phải lớn hơn hoặc bằng 0",
    });
  }

  try {
    const result = await sequelize.transaction(
      async (transaction) => {
        const allowed = await canAccessBranch(
          req,
          branchId
        );

        if (!allowed) {
          return {
            status: "FORBIDDEN" as const,
          };
        }

        const branch = await Branch.findByPk(
          branchId,
          { transaction }
        );

        if (!branch) {
          return {
            status: "BRANCH_NOT_FOUND" as const,
          };
        }

        const ingredient = await Ingredient.findByPk(
          ingredientId,
          { transaction }
        );

        if (!ingredient) {
          return {
            status: "INGREDIENT_NOT_FOUND" as const,
          };
        }

        if (ingredient.status !== "active") {
          return {
            status: "INGREDIENT_INACTIVE" as const,
          };
        }

        let inventory = await BranchInventory.findOne({
          where: {
            branch_id: branchId,
            ingredient_id: ingredientId,
          },
          transaction,
          lock: transaction.LOCK.UPDATE,
        });

        const previousQuantity = inventory
          ? Number(inventory.quantity)
          : 0;

        const difference =
          actualQuantity - previousQuantity;

        const isNewRecord = !inventory;

        if (!inventory) {
          inventory = await BranchInventory.create(
            {
              branch_id: branchId,
              ingredient_id: ingredientId,
              quantity: actualQuantity,
              minimum_stock: 0,
              is_verified: true,
              verified_at: new Date(),
              verified_by: req.user!.id,
            },
            { transaction }
          );
        } else {
          await inventory.update(
            {
              quantity: actualQuantity,
              is_verified: true,
              verified_at: new Date(),
              verified_by: req.user!.id,
            },
            { transaction }
          );
        }

        if (difference !== 0) {
          await InventoryTransaction.create(
            {
              branch_id: branchId,
              ingredient_id: ingredientId,
              type: "adjustment",
              quantity: difference,
              unit: ingredient.unit,
              reference_type: "physical_stocktake",
              reference_id: null,
              note:
                note ||
                `Kiểm kê thực tế. Số lượng trước kiểm kê: ${previousQuantity}; số lượng thực tế: ${actualQuantity}`,
              created_by: req.user!.id,
            },
            { transaction }
          );
        }

        return {
          status: "SUCCESS" as const,
          data: {
            branch_id: branchId,
            ingredient_id: ingredientId,
            ingredient_name: ingredient.name,
            previous_quantity: previousQuantity,
            actual_quantity: actualQuantity,
            difference,
            unit: ingredient.unit,
            is_verified: true,
            verified_at: inventory.verified_at,
            verified_by: req.user!.id,
            created_new_record: isNewRecord,
          },
        };
      }
    );

    switch (result.status) {
      case "FORBIDDEN":
        return res.status(403).json({
          message: "Bạn không có quyền kiểm kê chi nhánh này",
        });

      case "BRANCH_NOT_FOUND":
        return res.status(404).json({
          message: "Không tìm thấy chi nhánh",
        });

      case "INGREDIENT_NOT_FOUND":
        return res.status(404).json({
          message: "Không tìm thấy nguyên liệu",
        });

      case "INGREDIENT_INACTIVE":
        return res.status(400).json({
          message: "Nguyên liệu đang không hoạt động",
        });

      case "SUCCESS":
        return res.status(200).json({
          message: "Kiểm kê tồn kho thành công",
          data: result.data,
        });
    }
  } catch (error) {
    console.error("VERIFY INVENTORY ERROR:", error);

    return res.status(500).json({
      message: "Không thể kiểm kê tồn kho",
    });
  }
};
