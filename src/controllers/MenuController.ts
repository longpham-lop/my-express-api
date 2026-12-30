import { Request, Response } from "express";
import MenuItem from "../models/Menu";
import Category from "../models/Category";
import Branch from "../models/Branch";
import { Op } from "sequelize";

const parseBranchId = (
  value: unknown
): number | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return null;

  if (typeof value === "string" && value.trim() === "") {
    return undefined;
  }

  const branchId = Number(value);

  if (!Number.isInteger(branchId) || branchId <= 0) {
    return undefined;
  }
  
  return branchId;
};



/* ================= CREATE ================= */
export const createMenuItem = async (req: Request, res: Response) => {
  try {
    const {
      name,
      price,
      category_id,
      description,
      image,
      recipe_calculation_type,
      batch_yield,
      branch_id,
    } = req.body;

    if (!name || !price || !category_id) {
      return res.status(400).json({
        message: "name, price, category_id are required",
      });
    }

    const category = await Category.findByPk(category_id);

    if (!category) {
      return res.status(404).json({
        message: "Category not found",
      });
    }

    const parsedBranchId = parseBranchId(branch_id);

   
    if (branch_id !== undefined && parsedBranchId === undefined) {
      return res.status(400).json({
        message: "branch_id không hợp lệ",
      });
    }
    if (parsedBranchId !== null && parsedBranchId !== undefined) {
      const branch = await Branch.findByPk(parsedBranchId);

      if (!branch) {
        return res.status(404).json({
          message: "Chi nhánh không tồn tại",
        });
      }
    }
    const calculationType =
      recipe_calculation_type ?? "per_serving";

    const parsedBatchYield =
      batch_yield === undefined ||
      batch_yield === null ||
      batch_yield === ""
        ? null
        : Number(batch_yield);

    if (
      calculationType !== "per_serving" &&
      calculationType !== "per_batch"
    ) {
      return res.status(400).json({
        message: "Cách định lượng không hợp lệ",
      });
    }

    if (
      calculationType === "per_batch" &&
      (
        parsedBatchYield === null ||
        !Number.isFinite(parsedBatchYield) ||
        parsedBatchYield <= 0
      )
    ) {
      return res.status(400).json({
        message: "Số suất thành phẩm mỗi mẻ phải lớn hơn 0",
      });
    }

    if (
      calculationType === "per_serving" &&
      parsedBatchYield !== null
    ) {
      return res.status(400).json({
        message: "Món tính theo suất không cần khai báo số suất mỗi mẻ",
      });
    }

    const item = await MenuItem.create({
      name,
      price,
      category_id,
      description,
      image,
      branch_id: parsedBranchId ?? null,
      recipe_calculation_type: calculationType,
      batch_yield: parsedBatchYield,
    });

    return res.status(201).json({
      message: "Menu item created successfully",
      data: item,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Không thể tạo món ăn";

    console.error("CREATE MENU ITEM ERROR:", err);

    return res.status(500).json({ message });
  }
};

/* ================= GET ALL ================= */
/* ================= GET ALL ================= */
export const getAllMenuItems = async (
  req: Request,
  res: Response
) => {
  try {
    const branchIdParam = req.query.branch_id;
    const activeOnly = req.query.active_only === "true";

    let branchId: number | undefined;

    // Kiểm tra branch_id nếu có truyền lên
    if (branchIdParam !== undefined) {
      branchId = Number(branchIdParam);

      if (!Number.isInteger(branchId) || branchId <= 0) {
        return res.status(400).json({
          message: "branch_id không hợp lệ",
        });
      }
    }

    // Xây dựng điều kiện truy vấn
    const whereCondition = {
      is_deleted: false,

      ...(activeOnly
        ? { isActive: true }
        : {}),

      ...(branchId !== undefined
        ? {
            [Op.or]: [
              { branch_id: branchId },
              { branch_id: null },
            ],
          }
        : {}),
    };

    const items = await MenuItem.findAll({
      where: whereCondition,
      include: [
        {
          model: Category,
          as: "category",
          attributes: ["id", "name"],
        },
      ],
      order: [["id", "DESC"]],
    });

    return res.json({
      message: "Get all menu items success",
      data: items,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error
        ? err.message
        : "Không thể lấy danh sách món ăn";

    console.error("GET ALL MENU ITEMS ERROR:", err);

    return res.status(500).json({
      message,
    });
  }
};

/* ================= GET BY ID ================= */
export const getMenuItemById = async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);

    const item = await MenuItem.findByPk(id, {
      include: [
        {
          model: Category,
          as: "category",
        },
      ],
    });

    if (!item) {
      return res.status(404).json({
        message: "Menu item not found",
      });
    }

    return res.json(item);
  } catch (err: unknown) {
    console.error("GET MENU ITEM BY ID ERROR:", err);

    const message =
      err instanceof Error ? err.message : "Unknown server error";

    return res.status(500).json({ message });
  }
};
/* ================= UPDATE ================= */
export const updateMenuItem = async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);

    const item = await MenuItem.findByPk(id);
    if (!item) {
      return res.status(404).json({ message: "Menu item not found" });
    }

    const {
      recipe_calculation_type,
      batch_yield,
    } = req.body;

    const updateData = { ...req.body };
    if (req.body.branch_id !== undefined) {
      const parsedBranchId = parseBranchId(req.body.branch_id);

      if (parsedBranchId === undefined) {
        return res.status(400).json({
          message: "branch_id không hợp lệ",
        });
      }

      if (parsedBranchId !== null) {
        const branch = await Branch.findByPk(parsedBranchId);

        if (!branch) {
          return res.status(404).json({
            message: "Chi nhánh không tồn tại",
          });
        }
      }

      updateData.branch_id = parsedBranchId;
    }
    if (
      recipe_calculation_type !== undefined ||
      batch_yield !== undefined
    ) {
      const calculationType =
        recipe_calculation_type ??
        item.recipe_calculation_type ??
        "per_serving";

      const rawBatchYield =
        batch_yield !== undefined
          ? batch_yield
          : item.batch_yield;

      const parsedBatchYield =
        rawBatchYield === null || rawBatchYield === ""
          ? null
          : Number(rawBatchYield);

      if (
        calculationType !== "per_serving" &&
        calculationType !== "per_batch"
      ) {
        return res.status(400).json({
          message: "Cách định lượng không hợp lệ",
        });
      }

      if (
        calculationType === "per_batch" &&
        (
          parsedBatchYield === null ||
          !Number.isFinite(parsedBatchYield) ||
          parsedBatchYield <= 0
        )
      ) {
        return res.status(400).json({
          message: "Số suất thành phẩm mỗi mẻ phải lớn hơn 0",
        });
      }

      if (
        calculationType === "per_serving" &&
        parsedBatchYield !== null
      ) {
        return res.status(400).json({
          message: "Món tính theo suất không cần khai báo số suất mỗi mẻ",
        });
      }

      updateData.recipe_calculation_type = calculationType;
      updateData.batch_yield = parsedBatchYield;
    }

    await item.update(updateData);

    return res.json({
      message: "Menu item updated successfully",
      data: item,
    });
  } catch (err: any) {
    return res.status(500).json({ message: err.message });
  }
};

/* ================= DELETE ================= */
export const deleteMenuItem = async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);

    const item = await MenuItem.findByPk(id);
    if (!item) {
      return res.status(404).json({ message: "Menu item not found" });
    }

    await item.update({ is_deleted: true });

    return res.json({
      message: "Menu item deleted successfully",
    });
  } catch (err: any) {
    if (err.name === "SequelizeForeignKeyConstraintError") {
      return res.status(400).json({
        message: "Không thể xóa vì món ăn đã tồn tại trong đơn hàng!",
      });
    }

    return res.status(500).json({ message: err.message });
  }
  
};