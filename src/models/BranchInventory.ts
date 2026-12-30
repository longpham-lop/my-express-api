
import {
  DataTypes,
  Model,
  Optional,
} from "sequelize";

import sequelize from "../config/db";

interface BranchInventoryAttributes {
  id?: number;
  branch_id: number;
  ingredient_id: number;
  quantity: number;
  minimum_stock: number;
  is_verified: boolean;
  verified_at: Date | null;
  verified_by: number | null;
}

type BranchInventoryCreationAttributes = Optional<
  BranchInventoryAttributes,
  | "id"
  | "minimum_stock"
  | "is_verified"
  | "verified_at"
  | "verified_by"
>;

class BranchInventory extends Model<
  BranchInventoryAttributes,
  BranchInventoryCreationAttributes
> {
  declare id: number;
  declare branch_id: number;
  declare ingredient_id: number;
  declare quantity: number;
  declare minimum_stock: number;
  declare is_verified: boolean;
  declare verified_at: Date | null;
  declare verified_by: number | null;
}

BranchInventory.init(
  {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },

    branch_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    ingredient_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    quantity: {
      type: DataTypes.DECIMAL(12, 3),
      allowNull: false,
      defaultValue: 0,
      validate: {
        min: 0,
      },
    },

    minimum_stock: {
      type: DataTypes.DECIMAL(12, 3),
      allowNull: false,
      defaultValue: 0,
      validate: {
        min: 0,
      },
    },

    is_verified: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },

    verified_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    verified_by: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
  },
  {
    sequelize,
    tableName: "branch_inventory",
    timestamps: true,
    indexes: [
      {
        unique: true,
        fields: ["branch_id", "ingredient_id"],
      },
    ],
  }
);

export default BranchInventory;
