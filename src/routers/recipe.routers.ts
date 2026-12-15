
import { Router } from "express";

import {
  getAllRecipes,
  getRecipeByMenu,
  createRecipeItem,
  updateRecipeItem,
  deleteRecipeItem,
} from "../controllers/RecipeController";

import { authMiddleware } from "../middlewares/auth.middleware";
import { requireRole } from "../middlewares/role.middleware";

const router = Router();

// Xem toàn bộ công thức
router.get(
  "/",
  authMiddleware,
  requireRole(
    "admin",
    "chain_manager",
    "branch_manager",
    "waiter",
    "kitchen"
  ),
  getAllRecipes
);

// Xem công thức theo món
router.get(
  "/menu/:menuItemId",
  authMiddleware,
  requireRole(
    "admin",
    "chain_manager",
    "branch_manager",
    "waiter",
    "kitchen"
  ),
  getRecipeByMenu
);

// Chỉ Admin được thêm nguyên liệu vào công thức dùng chung
router.post(
  "/",
  authMiddleware,
  requireRole("admin"),
  createRecipeItem
);

// Chỉ Admin được sửa công thức dùng chung
router.put(
  "/:id",
  authMiddleware,
  requireRole("admin"),
  updateRecipeItem
);

// Chỉ Admin được xóa nguyên liệu khỏi công thức dùng chung
router.delete(
  "/:id",
  authMiddleware,
  requireRole("admin"),
  deleteRecipeItem
);

export default router;
