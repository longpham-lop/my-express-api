
import sequelize from "./config/db";
import { QueryTypes, Transaction } from "sequelize";
import {
    consumeInventoryForOrderItem,
    InventoryConsumptionError,
} from "./services/InventoryConsumptionService";

const BRANCH_ID = 1;
const TEST_ORDER_ITEM_ID = 987654326;

const INGREDIENT_IDS = [19, 20];

interface StockRow {
    ingredient_id: number;
    quantity: number | string;
}

interface CreatedByRow {
    created_by: number;
}

interface MenuRow {
    id: number;
}

interface TransactionCountRow {
    total: number;
}

async function runTest(): Promise<void> {
    let menuItemId: number | null = null;
    let originalStocks: StockRow[] = [];
    let cleanupRequired = false;

    try {
        console.log("===== KIEM THU XU LY DONG THOI =====");

        // 1. Lay nguoi thuc hien tu giao dich co san
        const users = await sequelize.query<CreatedByRow>(
            `
            SELECT created_by
            FROM inventory_transactions
            WHERE reference_type = 'order_item'
              AND reference_id = 83
              AND type = 'export'
            LIMIT 1
            `,
            { type: QueryTypes.SELECT }
        );

        if (users.length === 0) {
            throw new Error("Khong tim thay created_by.");
        }

        const createdBy = users[0].created_by;

        // 2. Luu ton kho ban dau
        originalStocks = await sequelize.query<StockRow>(
            `
            SELECT ingredient_id, quantity
            FROM branch_inventory
            WHERE branch_id = :branchId
              AND ingredient_id IN (:ingredientIds)
            ORDER BY ingredient_id
            `,
            {
                replacements: {
                    branchId: BRANCH_ID,
                    ingredientIds: INGREDIENT_IDS,
                },
                type: QueryTypes.SELECT,
            }
        );

        if (originalStocks.length !== 2) {
            throw new Error("Khong tim thay du ton kho cua hai nguyen lieu.");
        }

        for (const stock of originalStocks) {
            if (Number(stock.quantity) < 1) {
                throw new Error(
                    `Nguyen lieu ${stock.ingredient_id} khong du ton kho.`
                );
            }
        }

        console.log("Ton kho ban dau:");
        originalStocks.forEach((stock) => {
            console.log(
                `Ingredient ${stock.ingredient_id}: ${stock.quantity} kg`
            );
        });

        // 3. Tao menu kiem thu va cong thuc
        const menus = await sequelize.query<MenuRow>(
            `
            INSERT INTO menu_items (
                name,
                price,
                category_id,
                "isActive",
                is_deleted,
                "createdAt",
                "updatedAt",
                recipe_calculation_type
            )
            VALUES (
                'TEST_INVENTORY_CONCURRENT',
                10000,
                7,
                true,
                false,
                NOW(),
                NOW(),
                'per_serving'
            )
            RETURNING id
            `,
            { type: QueryTypes.SELECT }
        );

        menuItemId = menus[0].id;
        cleanupRequired = true;

        await sequelize.query(
            `
            INSERT INTO recipe_items (
                menu_item_id,
                ingredient_id,
                quantity,
                unit,
                "createdAt",
                "updatedAt"
            )
            VALUES
                (:menuId, 19, 1, 'kg', NOW(), NOW()),
                (:menuId, 20, 1, 'kg', NOW(), NOW())
            `,
            {
                replacements: { menuId: menuItemId },
                type: QueryTypes.INSERT,
            }
        );

        console.log("Menu Item ID:", menuItemId);
        console.log("Test Order Item ID:", TEST_ORDER_ITEM_ID);

        // 4. Tao hai transaction doc lap
        const transactionA = await sequelize.transaction();
        const transactionB = await sequelize.transaction();

        const runRequest = async (
            label: string,
            transaction: Transaction
        ): Promise<{
            label: string;
            success: boolean;
            message: string;
        }> => {
            try {
                await consumeInventoryForOrderItem(
                    {
                        orderItemId: TEST_ORDER_ITEM_ID,
                        orderId: TEST_ORDER_ITEM_ID,
                        branchId: BRANCH_ID,
                        menuItemId: menuItemId!,
                        orderItemQuantity: 1,
                        createdBy,
                    },
                    transaction
                );

                // Commit ngay khi mot yeu cau thanh cong
                await transaction.commit();

                return {
                    label,
                    success: true,
                    message: "Xuat kho thanh cong.",
                };
            } catch (error: unknown) {
                try {
                    await transaction.rollback();
                } catch {
                    // Transaction co the da ket thuc
                }

                return {
                    label,
                    success: false,
                    message:
                        error instanceof Error
                            ? error.message
                            : String(error),
                };
            }
        };

        // 5. Gui hai yeu cau gan nhu dong thoi
        const results = await Promise.all([
            runRequest("Nhan vien A", transactionA),
            runRequest("Nhan vien B", transactionB),
        ]);

        console.log("\nKet qua hai yeu cau:");

        results.forEach((result) => {
            console.log(
                `${result.label}: ${result.success ? "SUCCESS" : "REJECTED"}`
            );
            console.log(result.message);
        });

        const successCount = results.filter(
            (result) => result.success
        ).length;

        const rejectedCount = results.filter(
            (result) => !result.success
        ).length;

        if (successCount !== 1 || rejectedCount !== 1) {
            throw new Error(
                `Mong doi 1 SUCCESS va 1 REJECTED, nhung nhan ${successCount} SUCCESS va ${rejectedCount} REJECTED.`
            );
        }

        const rejectedResult = results.find(
            (result) => !result.success
        );

        if (
            !rejectedResult ||
            !(
                rejectedResult.message.includes("trước đó") ||
                rejectedResult.message.includes("trung") ||
                rejectedResult.message.includes("duplicate") ||
                rejectedResult.message.includes("unique")
            )
        ) {
            throw new Error(
                "Yeu cau bi tu choi nhung khong phai loi trung lap xuat kho."
            );
        }

        console.log(
            "\nPASS: Chi mot yeu cau xuat kho thanh cong."
        );

        // 6. Kiem tra so giao dich
        const counts = await sequelize.query<TransactionCountRow>(
            `
            SELECT COUNT(*)::int AS total
            FROM inventory_transactions
            WHERE reference_type = 'order_item'
              AND reference_id = :referenceId
              AND type = 'export'
            `,
            {
                replacements: {
                    referenceId: TEST_ORDER_ITEM_ID,
                },
                type: QueryTypes.SELECT,
            }
        );

        console.log(
            "So giao dich xuat kho:",
            counts[0].total
        );

        if (counts[0].total !== 2) {
            throw new Error(
                "So giao dich khong dung. Mong doi dung 2 giao dich."
            );
        }

        console.log(
            "PASS: Chi tao dung 2 giao dich xuat kho."
        );

        // 7. Kiem tra ton kho chi giam mot lan
        const stocksAfter = await sequelize.query<StockRow>(
            `
            SELECT ingredient_id, quantity
            FROM branch_inventory
            WHERE branch_id = :branchId
              AND ingredient_id IN (:ingredientIds)
            ORDER BY ingredient_id
            `,
            {
                replacements: {
                    branchId: BRANCH_ID,
                    ingredientIds: INGREDIENT_IDS,
                },
                type: QueryTypes.SELECT,
            }
        );

        console.log("\nTon kho sau kiem thu:");

        for (const original of originalStocks) {
            const current = stocksAfter.find(
                (stock) =>
                    stock.ingredient_id === original.ingredient_id
            );

            if (!current) {
                throw new Error(
                    `Khong tim thay ton kho ingredient ${original.ingredient_id}.`
                );
            }

            const expected = Number(original.quantity) - 1;

            console.log(
                `Ingredient ${original.ingredient_id}: ${current.quantity} kg`
            );

            if (Math.abs(Number(current.quantity) - expected) > 0.0001) {
                throw new Error(
                    `Ton kho ingredient ${original.ingredient_id} khong dung.`
                );
            }
        }

        console.log(
            "PASS: Ton kho chi bi tru mot lan."
        );

        console.log(
            "\nHOAN THANH: KIEM THU XU LY XUAT KHO DONG THOI."
        );
    } catch (error: unknown) {
        console.error("\nTEST FAILED:");

        console.error(
            error instanceof Error ? error.message : error
        );
    } finally {
        // 8. Don dep va khoi phuc du lieu
        if (cleanupRequired && menuItemId !== null) {
            try {
                const cleanupTransaction =
                    await sequelize.transaction();

                try {
                    await sequelize.query(
                        `
                        DELETE FROM inventory_transactions
                        WHERE reference_type = 'order_item'
                          AND reference_id = :referenceId
                          AND type = 'export'
                        `,
                        {
                            replacements: {
                                referenceId: TEST_ORDER_ITEM_ID,
                            },
                            transaction: cleanupTransaction,
                        }
                    );

                    for (const stock of originalStocks) {
                        await sequelize.query(
                            `
                            UPDATE branch_inventory
                            SET quantity = :quantity
                            WHERE branch_id = :branchId
                              AND ingredient_id = :ingredientId
                            `,
                            {
                                replacements: {
                                    quantity: stock.quantity,
                                    branchId: BRANCH_ID,
                                    ingredientId: stock.ingredient_id,
                                },
                                transaction: cleanupTransaction,
                            }
                        );
                    }

                    await sequelize.query(
                        `
                        DELETE FROM recipe_items
                        WHERE menu_item_id = :menuId
                        `,
                        {
                            replacements: { menuId: menuItemId },
                            transaction: cleanupTransaction,
                        }
                    );

                    await sequelize.query(
                        `
                        DELETE FROM menu_items
                        WHERE id = :menuId
                        `,
                        {
                            replacements: { menuId: menuItemId },
                            transaction: cleanupTransaction,
                        }
                    );

                    await cleanupTransaction.commit();

                    console.log(
                        "\nDa khoi phuc ton kho va xoa du lieu kiem thu."
                    );
                } catch (cleanupError) {
                    await cleanupTransaction.rollback();
                    throw cleanupError;
                }
            } catch (cleanupError: unknown) {
                console.error(
                    "CANH BAO: Loi khi don dep du lieu:",
                    cleanupError instanceof Error
                        ? cleanupError.message
                        : cleanupError
                );
            }
        }

        await sequelize.close();
    }
}

void runTest();
