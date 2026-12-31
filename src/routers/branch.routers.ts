import { Router } from "express";

import {
  assignStaff,
  createArea,
  createBranch,
  listAreas,
  listPublicBranches,
  listBranches,
  getStaffBranches,
  updateArea,
  deleteArea,
  updateBranch,
  updateBranchSettings,
  deleteBranch,
} from "../controllers/BranchController";

import { authMiddleware } from "../middlewares/auth.middleware";
import { requireRole } from "../middlewares/role.middleware";
import { requireChainManager } from "../middlewares/permission.middleware";

const router = Router();

/*
=====================================================
PUBLIC
=====================================================
*/

router.get(
  "/public",
  listPublicBranches
);

/*
=====================================================
XEM DANH SÁCH CHI NHÁNH
=====================================================
*/

router.get(
  "/",
  authMiddleware,
  requireRole(
    "admin",
    "chain_manager",
    "branch_manager",
    "waiter"
  ),
  listBranches
);

/*
=====================================================
XEM KHU VỰC
admin
chain_manager
branch_manager
waiter
=====================================================
*/

router.get(
  "/:id/areas",
  authMiddleware,
  requireRole(
    "admin",
    "chain_manager",
    "branch_manager",
    "waiter"
  ),
  listAreas
);

/*
=====================================================
QUẢN LÝ KHU VỰC
admin
chain_manager
branch_manager
=====================================================
*/

router.post(
  "/:id/areas",
  authMiddleware,
  requireRole(
    "admin",
    "chain_manager",
    "branch_manager"
  ),
  createArea
);

router.put(
  "/:id/areas/:areaId",
  authMiddleware,
  requireRole(
    "admin",
    "chain_manager",
    "branch_manager"
  ),
  updateArea
);

router.delete(
  "/:id/areas/:areaId",
  authMiddleware,
  requireRole(
    "admin",
    "chain_manager",
    "branch_manager"
  ),
  deleteArea
);

/*
=====================================================
QUẢN LÝ CHI NHÁNH
CHỈ ADMIN + CHAIN MANAGER
=====================================================
*/

router.use(
  authMiddleware,
  requireChainManager
);

// LẤY DANH SÁCH CHI NHÁNH ĐƯỢC PHÂN CÔNG CHO NHÂN VIÊN
router.get(
  "/staff/:userId/assignments",
  getStaffBranches
);

router.post(
  "/",
  createBranch
);

router.put(
  "/:id",
  updateBranch
);

router.delete(
  "/:id",
  deleteBranch
);

router.put(
  "/:id/settings",
  updateBranchSettings
);

router.put(
  "/:id/staff",
  assignStaff
);

export default router;