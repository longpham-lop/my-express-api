
import { Request, Response } from "express";

import {
   Branch,
  BranchSetting,
  StaffBranch,
  Table,
  TableArea,
  User,
  Order,
  Reservation,
  Purchase,
  InventoryTransaction,
  BranchInventory,
  Menu,
  Category,
} from "../models";

import type { AuthRequest } from "../middlewares/auth.middleware";
import { Op } from "sequelize";
import { getIO } from "../socket";

const timePattern = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

/**
 * =========================================================
 * HELPER - KIỂM TRA QUYỀN CHI NHÁNH
 * =========================================================
 *
 * Admin:
 * - Có quyền trên tất cả chi nhánh.
 *
 * Chain Manager:
 * - Chỉ có quyền trên chi nhánh được phân công.
 * - StaffBranch.is_active phải bằng true.
 *
 * Branch Manager / Waiter:
 * - Chỉ có quyền trên chi nhánh được gán trong tài khoản.
 */
const canAccessBranch = async (
  req: AuthRequest,
  branchId: number
): Promise<boolean> => {
  if (!req.user) {
    return false;
  }

  const {
    id: userId,
    role,
    branchId: userBranchId,
  } = req.user;

  // Admin được truy cập tất cả chi nhánh.
  if (role === "admin") {
    return true;
  }

  // Chain Manager chỉ được truy cập chi nhánh đang được phân công.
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

  // Branch Manager / Waiter chỉ được truy cập chi nhánh của mình.
  if (role === "branch_manager" || role === "waiter") {
    return (
      userBranchId !== null &&
      userBranchId !== undefined &&
      Number(userBranchId) === branchId
    );
  }

  return false;
};

/**
 * =========================================================
 * PUBLIC - DANH SÁCH CHI NHÁNH
 * =========================================================
 *
 * Không yêu cầu đăng nhập.
 *
 * Dùng cho:
 * - Website khách hàng
 * - Trang đặt bàn
 * - Trang địa điểm
 *
 * Không dùng API này cho Admin.
 */
export const listPublicBranches = async (
  _req: Request,
  res: Response
) => {
  try {
    const branches = await Branch.findAll({
      where: {
        status: "active",
      },
      attributes: [
        "id",
        "code",
        "name",
        "address",
        "phone",
        "opening_time",
        "closing_time",
        "is_accepting_reservations",
      ],
      order: [["name", "ASC"]],
    });

    return res.status(200).json({
      data: branches,
    });
  } catch (error) {
    console.error("LIST PUBLIC BRANCHES ERROR:", error);

    return res.status(500).json({
      message: "Không thể tải danh sách chi nhánh",
    });
  }
};

/**
 * =========================================================
 * LIST BRANCHES
 * =========================================================
 *
 * Admin:
 * - Xem tất cả chi nhánh.
 *
 * Chain Manager:
 * - Chỉ xem chi nhánh được phân công và đang hoạt động.
 *
 * Branch Manager / Waiter:
 * - Chỉ xem chi nhánh của mình.
 */
export const listBranches = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    const {
      id: userId,
      role,
      branchId,
    } = req.user;

    // Admin: xem tất cả chi nhánh.
    if (role === "admin") {
      const branches = await Branch.findAll({
        include: [
          {
            model: BranchSetting,
            as: "settings",
          },
        ],
        order: [["id", "ASC"]],
      });

      return res.status(200).json({
        data: branches,
      });
    }

    // Chain Manager: chỉ xem các chi nhánh được phân công.
    if (role === "chain_manager") {
      const assignments = await StaffBranch.findAll({
        where: {
          user_id: userId,
          is_active: true,
        },
        attributes: ["branch_id"],
      });

      const branchIds = [
        ...new Set(
          assignments.map((item) => Number(item.branch_id))
        ),
      ];

      if (branchIds.length === 0) {
        return res.status(200).json({
          data: [],
        });
      }

      const branches = await Branch.findAll({
        where: {
          id: {
            [Op.in]: branchIds,
          },
        },
        include: [
          {
            model: BranchSetting,
            as: "settings",
          },
        ],
        order: [["id", "ASC"]],
      });

      return res.status(200).json({
        data: branches,
      });
    }

    // Branch Manager / Waiter: chỉ xem chi nhánh của mình.
    if (role === "branch_manager" || role === "waiter") {
      if (branchId === null || branchId === undefined) {
        return res.status(403).json({
          message: "Tài khoản chưa được gán chi nhánh",
        });
      }

      const branches = await Branch.findAll({
        where: {
          id: branchId,
        },
        include: [
          {
            model: BranchSetting,
            as: "settings",
          },
        ],
        order: [["id", "ASC"]],
      });

      return res.status(200).json({
        data: branches,
      });
    }

    return res.status(403).json({
      message: "Bạn không có quyền xem danh sách chi nhánh",
    });
  } catch (error) {
    console.error("LIST BRANCHES ERROR:", error);

    return res.status(500).json({
      message: "Không thể lấy danh sách chi nhánh",
    });
  }
};

/**
 * =========================================================
 * CREATE BRANCH
 * =========================================================
 *
 * Chỉ Admin được phép tạo chi nhánh mới.
 *
 * Chain Manager không được tự tạo chi nhánh.
 */
export const createBranch = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    if (req.user.role !== "admin") {
      return res.status(403).json({
        message: "Chỉ Admin mới có quyền tạo chi nhánh mới",
      });
    }

    const {
      code,
      name,
      address,
      phone,
      opening_time = "09:00",
      closing_time = "22:00",
    } = req.body;

    // Validate dữ liệu bắt buộc.
    if (
      !code ||
      !name ||
      !address ||
      !timePattern.test(String(opening_time)) ||
      !timePattern.test(String(closing_time))
    ) {
      return res.status(400).json({
        message:
          "code, name, address và giờ mở/đóng hợp lệ là bắt buộc",
      });
    }

    // Chuẩn hóa mã chi nhánh.
    const normalizedCode = String(code)
      .trim()
      .toUpperCase();

    if (!normalizedCode) {
      return res.status(400).json({
        message: "Mã chi nhánh không được để trống",
      });
    }

    // Kiểm tra mã chi nhánh trùng.
    const existingBranch = await Branch.findOne({
      where: {
        code: normalizedCode,
      },
    });

    if (existingBranch) {
      return res.status(409).json({
        message: "Mã chi nhánh đã tồn tại",
      });
    }

    // Tạo chi nhánh.
    const branch = await Branch.create({
      code: normalizedCode,
      name: String(name).trim(),
      address: String(address).trim(),
      phone: phone ? String(phone).trim() : undefined,
      opening_time,
      closing_time,
    });

    // Tạo cấu hình mặc định.
    const settings = await BranchSetting.create({
      branch_id: branch.id!,
    });

    return res.status(201).json({
      data: {
        ...branch.toJSON(),
        settings,
      },
    });
  } catch (error) {
    console.error("CREATE BRANCH ERROR:", error);

    return res.status(500).json({
      message: "Không thể tạo chi nhánh",
    });
  }
};

/**
 * =========================================================
 * UPDATE BRANCH
 * =========================================================
 *
 * Admin:
 * - Cập nhật tất cả chi nhánh.
 *
 * Chain Manager:
 * - Chỉ cập nhật chi nhánh được phân công đang hoạt động.
 *
 * Branch Manager:
 * - Không có quyền gọi chức năng này.
 */
export const updateBranch = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    const branchId = Number(req.params.id);

    if (!Number.isInteger(branchId) || branchId <= 0) {
      return res.status(400).json({
        message: "ID chi nhánh không hợp lệ",
      });
    }

    // Kiểm tra quyền trước khi thao tác dữ liệu.
    if (!(await canAccessBranch(req, branchId))) {
      return res.status(403).json({
        message: "Bạn không có quyền cập nhật chi nhánh này",
      });
    }

    const branch = await Branch.findByPk(branchId);

    if (!branch) {
      return res.status(404).json({
        message: "Không tìm thấy chi nhánh",
      });
    }

    const allowedFields = [
      "name",
      "address",
      "phone",
      "opening_time",
      "closing_time",
      "is_accepting_reservations",
      "status",
    ] as const;

    const values: Record<string, unknown> = {};

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        values[field] = req.body[field];
      }
    }

    // Validate giờ mở cửa.
    if (
      values.opening_time !== undefined &&
      !timePattern.test(String(values.opening_time))
    ) {
      return res.status(400).json({
        message: "Giờ mở cửa phải theo định dạng HH:mm",
      });
    }

    // Validate giờ đóng cửa.
    if (
      values.closing_time !== undefined &&
      !timePattern.test(String(values.closing_time))
    ) {
      return res.status(400).json({
        message: "Giờ đóng cửa phải theo định dạng HH:mm",
      });
    }

    if (Object.keys(values).length === 0) {
      return res.status(400).json({
        message: "Không có dữ liệu để cập nhật",
      });
    }

    await branch.update(values);

    return res.status(200).json({
      data: branch,
    });
  } catch (error) {
    console.error("UPDATE BRANCH ERROR:", error);

    return res.status(500).json({
      message: "Không thể cập nhật chi nhánh",
    });
  }
};

/**
 * =========================================================
 * UPDATE BRANCH SETTINGS
 * =========================================================
 *
 * Admin:
 * - Cập nhật tất cả cấu hình chi nhánh.
 *
 * Chain Manager:
 * - Chỉ cập nhật cấu hình chi nhánh được phân công đang hoạt động.
 *
 * Branch Manager:
 * - Không có quyền gọi chức năng này.
 */
export const updateBranchSettings = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    const branchId = Number(req.params.id);

    if (!Number.isInteger(branchId) || branchId <= 0) {
      return res.status(400).json({
        message: "ID chi nhánh không hợp lệ",
      });
    }

    // Kiểm tra quyền trước khi tìm hoặc tạo settings.
    if (!(await canAccessBranch(req, branchId))) {
      return res.status(403).json({
        message: "Bạn không có quyền cập nhật cấu hình chi nhánh này",
      });
    }

    const branch = await Branch.findByPk(branchId);

    if (!branch) {
      return res.status(404).json({
        message: "Không tìm thấy chi nhánh",
      });
    }

    const fields = [
      "default_table_duration_minutes",
      "reservation_interval_minutes",
      "reservation_lead_time_minutes",
    ] as const;

    const values: Record<string, number> = {};

    for (const field of fields) {
      if (req.body[field] !== undefined) {
        const value = Number(req.body[field]);

        if (!Number.isInteger(value) || value <= 0) {
          return res.status(400).json({
            message: `${field} phải là số nguyên dương`,
          });
        }

        values[field] = value;
      }
    }

    if (Object.keys(values).length === 0) {
      return res.status(400).json({
        message: "Không có dữ liệu để cập nhật",
      });
    }

    const [settings] = await BranchSetting.findOrCreate({
      where: {
        branch_id: branchId,
      },
    });

    await settings.update(values);

    return res.status(200).json({
      data: settings,
    });
  } catch (error) {
    console.error("UPDATE BRANCH SETTINGS ERROR:", error);

    return res.status(500).json({
      message: "Không thể cập nhật cấu hình chi nhánh",
    });
  }
};

/**
 * =========================================================
 * LIST AREAS
 * =========================================================
 *
 * Admin:
 * - Xem tất cả khu vực.
 *
 * Chain Manager:
 * - Chỉ xem khu vực thuộc chi nhánh được phân công đang hoạt động.
 *
 * Branch Manager / Waiter:
 * - Chỉ xem khu vực thuộc chi nhánh của mình.
 */
export const listAreas = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    const branchId = Number(req.params.id);

    if (!Number.isInteger(branchId) || branchId <= 0) {
      return res.status(400).json({
        message: "Chi nhánh không hợp lệ",
      });
    }

    if (!(await canAccessBranch(req, branchId))) {
      return res.status(403).json({
        message: "Bạn không có quyền xem khu vực của chi nhánh này",
      });
    }

    const areas = await TableArea.findAll({
      where: {
        branch_id: branchId,
      },
      order: [["id", "ASC"]],
    });

    return res.status(200).json(areas);
  } catch (error) {
    console.error("LIST AREAS ERROR:", error);

    return res.status(500).json({
      message: "Không thể lấy danh sách khu vực",
    });
  }
};

/**
 * =========================================================
 * CREATE AREA
 * =========================================================
 *
 * Admin:
 * - Được tạo ở tất cả chi nhánh.
 *
 * Chain Manager:
 * - Chỉ được tạo ở chi nhánh được phân công đang hoạt động.
 *
 * Branch Manager:
 * - Chỉ được tạo ở chi nhánh của mình.
 */
export const createArea = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    const branchId = Number(req.params.id);

    if (!Number.isInteger(branchId) || branchId <= 0) {
      return res.status(400).json({
        message: "branch_id không hợp lệ",
      });
    }

    if (!(await canAccessBranch(req, branchId))) {
      return res.status(403).json({
        message: "Bạn không có quyền tạo khu vực cho chi nhánh này",
      });
    }

    const branch = await Branch.findByPk(branchId);

    if (!branch) {
      return res.status(404).json({
        message: "Không tìm thấy chi nhánh",
      });
    }

    const {
      name,
      sort_order,
    } = req.body;

    if (!String(name || "").trim()) {
      return res.status(400).json({
        message: "Tên khu vực không được để trống",
      });
    }

    let normalizedSortOrder = 0;

    if (sort_order !== undefined) {
      normalizedSortOrder = Number(sort_order);

      if (
        !Number.isInteger(normalizedSortOrder) ||
        normalizedSortOrder < 0
      ) {
        return res.status(400).json({
          message: "Thứ tự khu vực không hợp lệ",
        });
      }
    }

    const area = await TableArea.create({
      branch_id: branchId,
      name: String(name).trim(),
      sort_order: normalizedSortOrder,
    });

    return res.status(201).json({
      message: "Tạo khu vực thành công",
      data: area,
    });
  } catch (error) {
    console.error("CREATE AREA ERROR:", error);

    return res.status(500).json({
      message: "Không thể tạo khu vực",
    });
  }
};

/**
 * =========================================================
 * UPDATE AREA
 * =========================================================
 *
 * Admin:
 * - Được sửa tất cả khu vực.
 *
 * Chain Manager:
 * - Chỉ được sửa khu vực thuộc chi nhánh được phân công đang hoạt động.
 *
 * Branch Manager:
 * - Chỉ được sửa khu vực thuộc chi nhánh của mình.
 */
export const updateArea = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    const branchId = Number(req.params.id);
    const areaId = Number(req.params.areaId);

    if (!Number.isInteger(branchId) || branchId <= 0) {
      return res.status(400).json({
        message: "branch_id không hợp lệ",
      });
    }

    if (!Number.isInteger(areaId) || areaId <= 0) {
      return res.status(400).json({
        message: "area_id không hợp lệ",
      });
    }

    // Kiểm tra quyền chi nhánh trước khi thao tác Area.
    if (!(await canAccessBranch(req, branchId))) {
      return res.status(403).json({
        message: "Bạn không có quyền thao tác khu vực của chi nhánh này",
      });
    }

    // Area bắt buộc phải thuộc đúng chi nhánh.
    const area = await TableArea.findOne({
      where: {
        id: areaId,
        branch_id: branchId,
      },
    });

    if (!area) {
      return res.status(404).json({
        message: "Không tìm thấy khu vực",
      });
    }

    const {
      name,
      sort_order,
      is_active,
      status,
    } = req.body;

    if (name !== undefined) {
      if (!String(name).trim()) {
        return res.status(400).json({
          message: "Tên khu vực không được để trống",
        });
      }

      area.name = String(name).trim();
    }

    if (sort_order !== undefined) {
      const order = Number(sort_order);

      if (!Number.isInteger(order) || order < 0) {
        return res.status(400).json({
          message: "Thứ tự khu vực không hợp lệ",
        });
      }

      area.sort_order = order;
    }

    if (is_active !== undefined) {
      if (typeof is_active !== "boolean") {
        return res.status(400).json({
          message: "is_active phải là boolean",
        });
      }

      area.is_active = is_active;
    }

    // Tương thích với frontend cũ gửi status.
    // Model sử dụng is_active, không gán trực tiếp status.
    if (status !== undefined && is_active === undefined) {
      if (typeof status === "boolean") {
        area.is_active = status;
      } else if (typeof status === "string") {
        const normalized = status.toLowerCase();

        if (normalized === "active" || normalized === "inactive") {
          area.is_active = normalized === "active";
        }
      }
    }

    await area.save();

    return res.status(200).json({
      message: "Cập nhật khu vực thành công",
      data: area,
    });
  } catch (error) {
    console.error("UPDATE AREA ERROR:", error);

    return res.status(500).json({
      message: "Không thể cập nhật khu vực",
    });
  }
};

/**
 * =========================================================
 * DELETE AREA
 * =========================================================
 *
 * Không cho xóa Area nếu vẫn còn bàn.
 *
 * Quyền truy cập:
 * - Admin: tất cả chi nhánh.
 * - Chain Manager: chi nhánh được phân công đang hoạt động.
 * - Branch Manager: chi nhánh của mình.
 */
export const deleteArea = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    const branchId = Number(req.params.id);
    const areaId = Number(req.params.areaId);

    if (!Number.isInteger(branchId) || branchId <= 0) {
      return res.status(400).json({
        message: "branch_id không hợp lệ",
      });
    }

    if (!Number.isInteger(areaId) || areaId <= 0) {
      return res.status(400).json({
        message: "area_id không hợp lệ",
      });
    }

    if (!(await canAccessBranch(req, branchId))) {
      return res.status(403).json({
        message: "Bạn không có quyền xóa khu vực của chi nhánh này",
      });
    }

    const area = await TableArea.findOne({
      where: {
        id: areaId,
        branch_id: branchId,
      },
    });

    if (!area) {
      return res.status(404).json({
        message: "Không tìm thấy khu vực",
      });
    }

    const tableCount = await Table.count({
      where: {
        area_id: areaId,
      },
    });

    if (tableCount > 0) {
      return res.status(400).json({
        message:
          "Không thể xóa khu vực vì vẫn còn bàn thuộc khu vực này",
      });
    }

    await area.destroy();

    return res.status(200).json({
      message: "Xóa khu vực thành công",
    });
  } catch (error) {
    console.error("DELETE AREA ERROR:", error);

    return res.status(500).json({
      message: "Không thể xóa khu vực",
    });
  }
};

/**
 * =========================================================
 * PARSE OPTIONAL BOOLEAN
 * =========================================================
 */
const parseOptionalBoolean = (
  value: unknown
): boolean | undefined | null => {
  if (value === undefined) {
    return undefined;
  }

  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();

    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }

  return null;
};

/**
 * =========================================================
 * ASSIGN STAFF TO BRANCH
 * =========================================================
 *
 * Chỉ Admin và Chain Manager được phép.
 *
 * Admin:
 * - Được phân công nhân viên vào tất cả chi nhánh.
 *
 * Chain Manager:
 * - Chỉ được phân công nhân viên vào chi nhánh
 *   mà mình đang được phân công quản lý.
 */
export const assignStaff = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    const currentUser = req.user;

    if (!currentUser) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    const branchId = Number(req.params.id);
    const userId = Number(req.body.user_id);

    if (!Number.isInteger(branchId) || branchId <= 0) {
      return res.status(400).json({
        message: "ID chi nhánh không hợp lệ",
      });
    }

    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({
        message: "user_id không hợp lệ",
      });
    }

    // Kiểm tra quyền trước khi thao tác phân công.
    if (currentUser.role === "chain_manager") {
      const managedBranch = await StaffBranch.findOne({
        where: {
          user_id: currentUser.id,
          branch_id: branchId,
          is_active: true,
        },
      });

      if (!managedBranch) {
        return res.status(403).json({
          message: "Bạn không có quyền quản lý chi nhánh này",
        });
      }
    }

    const [branch, user] = await Promise.all([
      Branch.findByPk(branchId),
      User.findByPk(userId),
    ]);

    if (!branch || !user) {
      return res.status(404).json({
        message: "Không tìm thấy chi nhánh hoặc nhân viên",
      });
    }

    const isPrimaryValue = parseOptionalBoolean(
      req.body?.is_primary
    );

    const isActiveValue = parseOptionalBoolean(
      req.body?.is_active
    );

    if (
      isPrimaryValue === null ||
      isActiveValue === null
    ) {
      return res.status(400).json({
        message: "is_primary và is_active phải là boolean true/false",
      });
    }

    const isPrimary = isPrimaryValue ?? false;
    const isActive = isActiveValue ?? true;

    if (isPrimary && !isActive) {
      return res.status(400).json({
        message: "Chi nhánh không hoạt động không thể là chi nhánh chính",
      });
    }

    // Nếu đặt chi nhánh này làm chi nhánh chính,
    // bỏ trạng thái chính ở các phân công khác của nhân viên.
    if (isPrimary) {
      await StaffBranch.update(
        {
          is_primary: false,
        },
        {
          where: {
            user_id: userId,
            is_primary: true,
          },
        }
      );
    }

    const [assignment, created] = await StaffBranch.findOrCreate({
      where: {
        branch_id: branchId,
        user_id: userId,
      },
      defaults: {
        branch_id: branchId,
        user_id: userId,
        is_primary: isPrimary,
        is_active: isActive,
      },
    });

    // Nếu phân công đã tồn tại thì cập nhật.
    if (!created) {
      await assignment.update({
        is_primary: isPrimary,
        is_active: isActive,
      });
    }

    // Đồng bộ branch_id chính trên tài khoản nhân viên.
    if (isPrimary) {
      await user.update({
        branch_id: branchId,
      });
    }

    // Thông báo thay đổi phân công qua Socket.IO.
    try {
      getIO()
        .to(`user:${userId}`)
        .emit("branch-assignments-updated", {
          userId,
          branchId,
          is_primary: isPrimary,
          is_active: isActive,
        });
    } catch (socketError: unknown) {
      console.warn(
        "BRANCH ASSIGNMENT SOCKET WARNING:",
        socketError
      );
    }

    return res.status(created ? 201 : 200).json({
      data: assignment,
    });
  } catch (error) {
    console.error("ASSIGN STAFF ERROR:", error);

    return res.status(500).json({
      message: "Không thể phân công nhân viên",
    });
  }
};

/**
 * =========================================================
 * GET STAFF BRANCHES
 * =========================================================
 *
 * Admin:
 * - Xem toàn bộ phân công của nhân viên.
 *
 * Chain Manager:
 * - Chỉ xem phân công thuộc các chi nhánh mình đang quản lý.
 */
export const getStaffBranches = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    const userId = Number(req.params.userId);

    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({
        message: "ID nhân viên không hợp lệ",
      });
    }

    const targetUser = await User.findByPk(userId);

    if (!targetUser) {
      return res.status(404).json({
        message: "Không tìm thấy nhân viên",
      });
    }

    let branchIds: number[] | null = null;

    if (req.user.role === "chain_manager") {
      const managedAssignments = await StaffBranch.findAll({
        where: {
          user_id: req.user.id,
          is_active: true,
        },
        attributes: ["branch_id"],
      });

      branchIds = [
        ...new Set(
          managedAssignments.map((item) => Number(item.branch_id))
        ),
      ];

      if (branchIds.length === 0) {
        return res.status(200).json({
          data: [],
        });
      }
    }

    const assignments = await StaffBranch.findAll({
      where: {
        user_id: userId,
        ...(branchIds !== null
          ? {
              branch_id: {
                [Op.in]: branchIds,
              },
            }
          : {}),
      },
      attributes: [
        "id",
        "user_id",
        "branch_id",
        "is_primary",
        "is_active",
      ],
      order: [
        ["is_primary", "DESC"],
        ["branch_id", "ASC"],
      ],
    });

    return res.status(200).json({
      data: assignments,
    });
  } catch (error) {
    console.error("GET STAFF BRANCHES ERROR:", error);

    return res.status(500).json({
      message: "Không thể lấy danh sách chi nhánh được phân công",
    });
  }
};

/**
 * =========================================================
 * DELETE BRANCH
 * =========================================================
 *
 * Chỉ Admin được xóa chi nhánh.
 * Không cho xóa nếu chi nhánh đã phát sinh dữ liệu liên quan.
 */
export const deleteBranch = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      });
    }

    if (req.user.role !== "admin") {
      return res.status(403).json({
        message: "Chỉ Admin mới có quyền xóa chi nhánh",
      });
    }

    const branchId = Number(req.params.id);

    if (!Number.isInteger(branchId) || branchId <= 0) {
      return res.status(400).json({
        message: "ID chi nhánh không hợp lệ",
      });
    }

    const branch = await Branch.findByPk(branchId);

    if (!branch) {
      return res.status(404).json({
        message: "Không tìm thấy chi nhánh",
      });
    }

    const [
      orderCount,
      reservationCount,
      tableCount,
      areaCount,
      staffCount,
      purchaseCount,
      transactionCount,
      inventoryCount,
      menuCount,
      categoryCount,
      userCount,
    ] = await Promise.all([
      Order.count({ where: { branch_id: branchId } }),
      Reservation.count({ where: { branch_id: branchId } }),
      Table.count({ where: { branch_id: branchId } }),
      TableArea.count({ where: { branch_id: branchId } }),
      StaffBranch.count({ where: { branch_id: branchId } }),
      Purchase.count({ where: { branch_id: branchId } }),
      InventoryTransaction.count({ where: { branch_id: branchId } }),
      BranchInventory.count({ where: { branch_id: branchId } }),
      Menu.count({ where: { branch_id: branchId } }),
      Category.count({ where: { branch_id: branchId } }),
      User.count({ where: { branch_id: branchId } }),
    ]);

    const hasRelatedData =
      orderCount > 0 ||
      reservationCount > 0 ||
      tableCount > 0 ||
      areaCount > 0 ||
      staffCount > 0 ||
      purchaseCount > 0 ||
      transactionCount > 0 ||
      inventoryCount > 0 ||
      menuCount > 0 ||
      categoryCount > 0 ||
      userCount > 0;

    if (hasRelatedData) {
      return res.status(409).json({
        message:
          "Không thể xóa chi nhánh vì đã phát sinh dữ liệu vận hành. Hãy chuyển chi nhánh sang trạng thái tạm ngừng thay vì xóa.",
        details: {
          orders: orderCount,
          reservations: reservationCount,
          tables: tableCount,
          areas: areaCount,
          staff: staffCount,
          purchases: purchaseCount,
          inventoryTransactions: transactionCount,
          inventory: inventoryCount,
          menus: menuCount,
          categories: categoryCount,
          users: userCount,
        },
      });
    }

    // Chỉ xóa cấu hình sau khi đã xác nhận không có dữ liệu liên quan.
    await BranchSetting.destroy({
      where: { branch_id: branchId },
    });

    await branch.destroy();

    return res.status(200).json({
      message: "Xóa chi nhánh thành công",
    });
  } catch (error) {
    console.error("DELETE BRANCH ERROR:", error);

    return res.status(500).json({
      message: "Không thể xóa chi nhánh",
    });
  }
};
