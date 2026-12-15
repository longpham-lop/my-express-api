
import { Response } from "express";
import { Op, WhereOptions } from "sequelize";

import InventoryTransaction from "../models/InventoryTransaction";
import Branch from "../models/Branch";
import Ingredient from "../models/Ingredient";
import User from "../models/User";
import StaffBranch from "../models/StaffBranch";

import type { AuthRequest } from "../middlewares/auth.middleware";

const VALID_TYPES = ["import", "export", "adjustment"];

const VIEW_ROLES = [
  "admin",
  "chain_manager",
  "branch_manager",
  "waiter",
  "kitchen",
  "cashier",
];

/**
 * Kiểm tra quyền truy cập chi nhánh.
 *
 * Admin: toàn hệ thống.
 * Chain Manager: chi nhánh được phân công và đang active.
 * Các vai trò còn lại: chi nhánh trong tài khoản.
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

  return (
    userBranchId !== null &&
    userBranchId !== undefined &&
    Number(userBranchId) === branchId
  );
};

/**
 * GET ALL INVENTORY TRANSACTIONS
 */
const getAllInventoryTransactions = async (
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
        message: "Bạn không có quyền xem lịch sử giao dịch kho",
      });
    }

    const whereCondition: WhereOptions = {};

    // 1. Giới hạn phạm vi chi nhánh
    const branchQuery = req.query.branch_id;

    let requestedBranchId: number | undefined;

    if (branchQuery !== undefined && branchQuery !== "") {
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

    if (req.user.role === "admin") {
      if (requestedBranchId !== undefined) {
        whereCondition.branch_id = requestedBranchId;
      }
    } else if (req.user.role === "chain_manager") {
      const assignments = await StaffBranch.findAll({
        where: {
          user_id: req.user.id,
          is_active: true,
        },
        attributes: ["branch_id"],
      });

      const assignedBranchIds = [
        ...new Set(
          assignments.map((item) => Number(item.branch_id))
        ),
      ];

      if (requestedBranchId !== undefined) {
        if (!assignedBranchIds.includes(requestedBranchId)) {
          return res.status(403).json({
            message:
              "Bạn không có quyền xem lịch sử giao dịch của chi nhánh này",
          });
        }

        whereCondition.branch_id = requestedBranchId;
      } else {
        whereCondition.branch_id = {
          [Op.in]: assignedBranchIds,
        };
      }
    } else {
      const userBranchId = Number(req.user.branchId);

      if (
        !req.user.branchId ||
        !Number.isInteger(userBranchId) ||
        userBranchId <= 0
      ) {
        return res.status(403).json({
          message: "Tài khoản chưa được gán chi nhánh",
        });
      }

      if (
        requestedBranchId !== undefined &&
        requestedBranchId !== userBranchId
      ) {
        return res.status(403).json({
          message:
            "Bạn không có quyền xem lịch sử giao dịch của chi nhánh khác",
        });
      }

      whereCondition.branch_id = userBranchId;
    }

    // 2. Lọc theo loại giao dịch
    const typeQuery = req.query.type;

    if (typeQuery !== undefined && typeQuery !== "") {
      if (
        typeof typeQuery !== "string" ||
        !VALID_TYPES.includes(typeQuery)
      ) {
        return res.status(400).json({
          message: "Loại giao dịch không hợp lệ",
        });
      }

      whereCondition.type = typeQuery;
    }

    // 3. Lọc theo nguyên liệu
    const ingredientQuery = req.query.ingredient_id;

    if (ingredientQuery !== undefined && ingredientQuery !== "") {
      const ingredientId = Number(ingredientQuery);

      if (
        !Number.isInteger(ingredientId) ||
        ingredientId <= 0
      ) {
        return res.status(400).json({
          message: "ingredient_id không hợp lệ",
        });
      }

      whereCondition.ingredient_id = ingredientId;
    }

    // 4. Lọc theo ngày giao dịch
    const startDateQuery = req.query.start_date;
    const endDateQuery = req.query.end_date;

    const parseDate = (value: unknown): Date | null => {
      if (
        typeof value !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value)
      ) {
        return null;
      }

      const date = new Date(`${value}T00:00:00.000Z`);

      if (
        Number.isNaN(date.getTime()) ||
        date.toISOString().slice(0, 10) !== value
      ) {
        return null;
      }

      return date;
    };

    let startDate: Date | undefined;
    let endDateExclusive: Date | undefined;

    if (startDateQuery !== undefined && startDateQuery !== "") {
      const parsedStart = parseDate(startDateQuery);

      if (!parsedStart) {
        return res.status(400).json({
          message:
            "start_date không hợp lệ. Định dạng yêu cầu: YYYY-MM-DD",
        });
      }

      startDate = parsedStart;
    }

    if (endDateQuery !== undefined && endDateQuery !== "") {
      const parsedEnd = parseDate(endDateQuery);

      if (!parsedEnd) {
        return res.status(400).json({
          message:
            "end_date không hợp lệ. Định dạng yêu cầu: YYYY-MM-DD",
        });
      }

      endDateExclusive = new Date(
        parsedEnd.getTime() + 24 * 60 * 60 * 1000
      );
    }

    if (
      startDate &&
      endDateExclusive &&
      startDate.getTime() >= endDateExclusive.getTime()
    ) {
      return res.status(400).json({
        message: "Ngày bắt đầu không được sau ngày kết thúc",
      });
    }

    if (startDate || endDateExclusive) {
      whereCondition.createdAt = {
        ...(startDate && {
          [Op.gte]: startDate,
        }),
        ...(endDateExclusive && {
          [Op.lt]: endDateExclusive,
        }),
      };
    }

    // 5. Phân trang
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 10);

    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      return res.status(400).json({
        message: "page hoặc limit không hợp lệ",
      });
    }

    const offset = (page - 1) * limit;

    // 6. Lấy dữ liệu
    const { count, rows } =
      await InventoryTransaction.findAndCountAll({
        where: whereCondition,
        include: [
          {
            model: Branch,
            as: "branch",
          },
          {
            model: Ingredient,
            as: "ingredient",
          },
          {
            model: User,
            as: "creator",
            attributes: ["id", "name", "email"],
            required: false,
          },
        ],
        order: [["id", "DESC"]],
        limit,
        offset,
      });

    return res.json({
      data: rows,
      pagination: {
        page,
        limit,
        total: count,
        totalPages: Math.ceil(count / limit),
      },
    });
  } catch (error) {
    console.error(
      "GET INVENTORY TRANSACTIONS ERROR:",
      error
    );

    return res.status(500).json({
      message: "Không thể lấy lịch sử giao dịch kho",
    });
  }
};

/**
 * GET INVENTORY TRANSACTION BY ID
 */
const getInventoryTransactionById = async (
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
        message: "Bạn không có quyền xem giao dịch kho",
      });
    }

    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({
        message: "Transaction id không hợp lệ",
      });
    }

    const inventoryTransaction =
      await InventoryTransaction.findByPk(id, {
        include: [
          {
            model: Branch,
            as: "branch",
          },
          {
            model: Ingredient,
            as: "ingredient",
          },
          {
            model: User,
            as: "creator",
            attributes: ["id", "name", "email"],
            required: false,
          },
        ],
      });

    if (!inventoryTransaction) {
      return res.status(404).json({
        message: "Không tìm thấy giao dịch kho",
      });
    }

    const hasAccess = await canAccessBranch(
      req,
      Number(inventoryTransaction.branch_id)
    );

    if (!hasAccess) {
      return res.status(403).json({
        message:
          "Bạn không có quyền xem giao dịch của chi nhánh khác",
      });
    }

    return res.json(inventoryTransaction);
  } catch (error) {
    console.error(
      "GET INVENTORY TRANSACTION ERROR:",
      error
    );

    return res.status(500).json({
      message: "Không thể lấy giao dịch kho",
    });
  }
};

export {
  getAllInventoryTransactions,
  getInventoryTransactionById,
};
