import { beforeEach, describe, expect, it, vi } from "vitest";
import { seedRoleSources } from "../../../prisma/dictionary/roles-data";
import { buildRoleDictionary } from "./classify";

vi.mock("server-only", () => ({}));

interface Row {
    id: string;
    title: string;
    profileId: string;
}

// Base simulada: la tabla de puestos, con su restricción única por perfil y título
const store = vi.hoisted(() => ({ rows: [] as Array<{ id: string; title: string; profileId: string }>, nextId: 1 }));
const tx = vi.hoisted(() => ({
    position: { findMany: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
}));
// Sin candado: cada transacción corre apenas la piden, como en read committed
const db = vi.hoisted(() => ({ $transaction: vi.fn(), position: { findMany: vi.fn() } }));
const withProfileLock = vi.hoisted(() => vi.fn());
const catalog = vi.hoisted(() => ({ getRoleCatalog: vi.fn() }));

vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@/lib/profileLock", () => ({ withProfileLock }));
vi.mock("./dictionary", () => catalog);

import { saveDesiredRoles } from "./save";

const roles = seedRoleSources().filter((role) => role.name !== "Otros");
const names = roles.map((role) => role.name);
const firstTen = names.slice(0, 10);
const otherTen = names.slice(10, 20);

const titles = () => store.rows.map((row) => row.title).sort();

beforeEach(() => {
    vi.clearAllMocks();
    store.rows = [];
    store.nextId = 1;
    catalog.getRoleCatalog.mockResolvedValue({
        dictionary: buildRoleDictionary(seedRoleSources()),
        names: new Map(seedRoleSources().map((role) => [role.id, role.name])),
    });

    tx.position.findMany.mockImplementation(async ({ where }: { where: { profileId: string } }) => {
        // Lee y después cede el turno: acá es donde dos guardados simultáneos se cruzan
        const found = store.rows.filter((row) => row.profileId === where.profileId);
        await new Promise((resolve) => setTimeout(resolve, 0));
        return found;
    });
    tx.position.deleteMany.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) => {
        store.rows = store.rows.filter((row) => !where.id.in.includes(row.id));
    });
    tx.position.createMany.mockImplementation(
        async ({ data, skipDuplicates }: { data: Array<Omit<Row, "id">>; skipDuplicates?: boolean }) => {
            for (const row of data) {
                const repeated = store.rows.some((other) => other.profileId === row.profileId && other.title === row.title);
                if (repeated && !skipDuplicates) throw new Error("Unique constraint failed on (profileId, title)");
                if (!repeated) store.rows.push({ id: `p${store.nextId++}`, ...row });
            }
        }
    );

    db.$transaction.mockImplementation(async (fn: (client: typeof tx) => unknown) => fn(tx));
    // El candado del perfil hace esperar al segundo pedido hasta que termine el primero
    let queue: Promise<unknown> = Promise.resolve();
    withProfileLock.mockImplementation((_profileId: string, fn: (client: typeof tx) => unknown) => {
        const run = queue.then(() => fn(tx));
        queue = run.catch(() => undefined);
        return run;
    });
});

describe("saveDesiredRoles", () => {
    it("reemplaza los puestos del perfil por la lista validada", async () => {
        store.rows = [
            { id: "old-1", title: firstTen[0], profileId: "profile-1" },
            { id: "old-2", title: firstTen[1], profileId: "profile-1" },
            { id: "ajeno", title: firstTen[1], profileId: "profile-2" },
        ];

        const result = await saveDesiredRoles("profile-1", [firstTen[1], firstTen[2], "Astronauta"]);

        expect(result).toEqual({ ok: true, data: { roles: [firstTen[1], firstTen[2]], dropped: ["Astronauta"] } });
        expect(store.rows.filter((row) => row.profileId === "profile-1").map((row) => row.title).sort())
            .toEqual([firstTen[1], firstTen[2]].sort());
        // Lo de otro perfil no se toca
        expect(store.rows.some((row) => row.id === "ajeno")).toBe(true);
    });

    it("lee, borra y crea dentro del candado del perfil", async () => {
        await saveDesiredRoles("profile-1", firstTen);

        expect(withProfileLock).toHaveBeenCalledTimes(1);
        expect(withProfileLock).toHaveBeenCalledWith("profile-1", expect.any(Function));
        expect(db.$transaction).not.toHaveBeenCalled();
    });

    it("dos guardados simultáneos con listas distintas no superan el tope: queda una de las dos listas", async () => {
        const results = await Promise.all([
            saveDesiredRoles("profile-1", firstTen),
            saveDesiredRoles("profile-1", otherTen),
        ]);

        expect(results.every((result) => result.ok)).toBe(true);
        expect(store.rows).toHaveLength(10);
        expect(titles()).toEqual([...otherTen].sort());
    });

    it("dos guardados simultáneos con la misma lista no chocan contra la restricción única", async () => {
        const results = await Promise.all([
            saveDesiredRoles("profile-1", firstTen),
            saveDesiredRoles("profile-1", firstTen),
        ]);

        expect(results.every((result) => result.ok)).toBe(true);
        expect(titles()).toEqual([...firstTen].sort());
    });

    it("pide que la base saltee los títulos repetidos al crear", async () => {
        await saveDesiredRoles("profile-1", firstTen.slice(0, 2));

        expect(tx.position.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
    });

    it("rechaza más puestos que el tope sin tocar la base", async () => {
        const result = await saveDesiredRoles("profile-1", names.slice(0, 11));

        expect(result.ok).toBe(false);
        expect(withProfileLock).not.toHaveBeenCalled();
        expect(store.rows).toHaveLength(0);
    });
});
