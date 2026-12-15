import { DataTypes, Model } from "sequelize";
import sequelize from "../config/db";


export interface MenuItemAttributes {
  id?: number;
  branch_id?: number | null;
  recipe_calculation_type?: "per_serving" | "per_batch";
  batch_yield?: number | null;
  name: string;
  price: number;
  category_id: number;
  description?: string;
  image: string;
  isActive?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
  is_deleted?: boolean | null;
}

class Menu extends Model<MenuItemAttributes> implements MenuItemAttributes {
  public id!: number;
  public branch_id?: number | null;
  public recipe_calculation_type!: "per_serving" | "per_batch";
  public batch_yield!: number | null;
  public name!: string;
  public price!: number;
  public category_id!: number;
  public description?: string;
  public image!: string;
  public isActive!: boolean;
  public is_deleted!: boolean | null;

  public readonly createdAt!: Date;
  public readonly updatedAt!: Date;
}

// Khởi tạo model
Menu.init(
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    branch_id: { type: DataTypes.INTEGER, allowNull: true },
    recipe_calculation_type: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: "per_serving",
    },

    batch_yield: {
      type: DataTypes.DECIMAL(12, 3),
      allowNull: true,
    },
    name: { type: DataTypes.STRING, allowNull: false },
    price: { type: DataTypes.FLOAT, allowNull: false },
    category_id: { type: DataTypes.INTEGER, allowNull: false, field: "category_id" },
    description: { type: DataTypes.STRING, allowNull: true },
    image: { type: DataTypes.TEXT, allowNull: true },
    isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
    is_deleted: { type: DataTypes.BOOLEAN, defaultValue: false },
  },
  {
    sequelize,
    tableName: "menu_items",
    timestamps: true,
  }
);

// ⚡ Thiết lập quan hệ SAU khi cả 2 model đã init


export default Menu;
