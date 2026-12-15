
import { Response } from "express";
import { Op } from "sequelize";

import sequelize from "../config/db";
import BranchInventory from "../models/BranchInventory";
import Branch from "../models/Branch";
import Ingredient from "../models/Ingredient";
import StaffBranch from "../models/StaffBranch";
import { AuthRequest } from "../middlewares/auth.middleware";

const getLowStockInventory = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    const role = req.user.role;
    const whereCondition: Record<string, unknown> = {};

    // Kiểm tra branch_id nếu người dùng truyền lên.
    let requestedBranchId: number | undefined;

    if (req.query.branch_id !== undefined) {
      requestedBranchId = Number(req.query.branch_id);

      if (
        !Number.isInteger(requestedBranchId) ||
        requestedBranchId <= 0
      ) {
        return res.status(400).json({
          message: "branch_id không hợp lệ",
        });
      }
    }

    // ADMIN: được xem toàn bộ chi nhánh.
    if (role === "admin") {
      if (requestedBranchId !== undefined) {
        whereCondition.branch_id = requestedBranchId;
      }
    }

    // CHAIN_MANAGER: chỉ xem các chi nhánh được phân công
    // và đang có trạng thái is_active = true.
    else if (role === "chain_manager") {
      const staffBranches = await StaffBranch.findAll({
        where: {
          user_id: req.user.id,
          is_active: true,
        },
        attributes: ["branch_id"],
      });

      const allowedBranchIds = staffBranches.map(
        (item) => Number(item.branch_id)
      );

      if (requestedBranchId !== undefined) {
        if (!allowedBranchIds.includes(requestedBranchId)) {
          return res.status(403).json({
            message: "Bạn không có quyền xem tồn kho của chi nhánh này",
          });
        }

        whereCondition.branch_id = requestedBranchId;
      } else {
        whereCondition.branch_id = {
          [Op.in]: allowedBranchIds,
        };
      }
    }

    // BRANCH_MANAGER, KITCHEN và các vai trò không có
    // quyền xem toàn hệ thống: chỉ xem chi nhánh của mình.
    else {
      const ownBranchId = Number(req.user.branchId);

      if (!Number.isInteger(ownBranchId) || ownBranchId <= 0) {
        return res.status(403).json({
          message: "Tài khoản chưa được gán chi nhánh",
        });
      }

      if (
        requestedBranchId !== undefined &&
        requestedBranchId !== ownBranchId
      ) {
        return res.status(403).json({
          message: "Bạn không có quyền xem tồn kho của chi nhánh này",
        });
      }

      whereCondition.branch_id = ownBranchId;
    }

    const lowStockItems = await BranchInventory.findAll({
      where: {
        ...whereCondition,
        [Op.and]: [
          sequelize.where(
            sequelize.col("BranchInventory.quantity"),
            Op.lte,
            sequelize.col("BranchInventory.minimum_stock")
          ),
        ],
      },
      include: [
        {
          model: Branch,
          as: "branch",
          required: true,
        },
        {
          model: Ingredient,
          as: "ingredient",
          required: true,
          where: {
            status: "active",
          },
        },
      ],
      order: [
        ["branch_id", "ASC"],
        ["ingredient_id", "ASC"],
      ],
    });

    return res.status(200).json({
      message: "Lấy danh sách nguyên liệu tồn kho thấp thành công",
      data: lowStockItems,
      total: lowStockItems.length,
    });
  } catch (error) {
    console.error("GET LOW STOCK INVENTORY ERROR:", error);

    return res.status(500).json({
      message: "Không thể lấy danh sách nguyên liệu tồn kho thấp",
    });
  }
};

export { getLowStockInventory };
