import { beforeEach, describe, expect, it, vi } from "vitest";
import { SEED_SECTOR } from "../../prisma/dictionary/roles-data";

vi.mock("server-only", () => ({}));

interface ApplicationRow {
    id: string;
    jobTitle: string;
    profileId: string;
    canonicalPositionId: string | null;
    seniority: string | null;
}
interface RoleRow {
    id: string;
    name: string;
    sectorId: string | null;
}
interface AliasRow {
    aliasText: string;
    canonicalPositionId: string;
}
interface SectorRow {
    id: string;
    name: string;
    isActive: boolean;
}

// Base simulada: postulaciones, roles con sus alias y sectores, con las consultas que usan las acciones
const store = vi.hoisted(() => ({
    applications: [] as ApplicationRow[],
    roles: [] as RoleRow[],
    aliases: [] as AliasRow[],
    sectors: [] as SectorRow[],
}));
const guards = vi.hoisted(() => ({ isAdminSession: vi.fn() }));
const db = vi.hoisted(() => {
    const roleName = (id: string) => store.roles.find((role) => role.id === id)!.name;
    const pendingRows = () => store.applications.filter((row) => row.canonicalPositionId === null);

    return {
        jobApplication: {
            findMany: vi.fn(async ({ where, take }: { where: { id?: { gt: string } }; take?: number }) => {
                const after = where.id?.gt;
                const rows = pendingRows()
                    .filter((row) => !after || row.id > after)
                    .sort((a, b) => a.id.localeCompare(b.id));
                return rows.slice(0, take ?? rows.length).map(({ id, jobTitle }) => ({ id, jobTitle }));
            }),
            updateMany: vi.fn(async ({ where, data }: { where: { id: { in: string[] } }; data: Partial<ApplicationRow> }) => {
                const ids = new Set(where.id.in);
                const rows = pendingRows().filter((row) => ids.has(row.id));
                rows.forEach((row) => Object.assign(row, data));
                return { count: rows.length };
            }),
            count: vi.fn(async (args?: { where?: unknown }) => (args?.where ? pendingRows().length : store.applications.length)),
        },
        // La consulta de la cola: por título, las postulaciones y el peso con el tope por perfil
        $queryRaw: vi.fn(async (_sql: TemplateStringsArray, perProfileCap: number, limit: number) => {
            const perProfile = new Map<string, { jobTitle: string; n: number }>();
            for (const row of pendingRows()) {
                const key = `${row.jobTitle}|${row.profileId}`;
                const pair = perProfile.get(key) ?? { jobTitle: row.jobTitle, n: 0 };
                pair.n++;
                perProfile.set(key, pair);
            }
            const titles = new Map<string, { jobTitle: string; applications: number; weight: number }>();
            for (const { jobTitle, n } of perProfile.values()) {
                const title = titles.get(jobTitle) ?? { jobTitle, applications: 0, weight: 0 };
                title.applications += n;
                title.weight += Math.min(n, perProfileCap);
                titles.set(jobTitle, title);
            }
            return Array.from(titles.values())
                .sort((a, b) => b.weight - a.weight || a.jobTitle.localeCompare(b.jobTitle))
                .slice(0, limit);
        }),
        canonicalPosition: {
            findMany: vi.fn(async () =>
                store.roles.map((role) => ({
                    id: role.id,
                    name: role.name,
                    aliases: store.aliases.filter((alias) => alias.canonicalPositionId === role.id),
                }))
            ),
            findUnique: vi.fn(async ({ where }: { where: { id: string } }) => store.roles.find((role) => role.id === where.id) ?? null),
            findFirst: vi.fn(async ({ where }: { where: { name: { equals: string } } }) =>
                store.roles.find((role) => role.name.toLowerCase() === where.name.equals.toLowerCase()) ?? null
            ),
            create: vi.fn(async ({ data }: { data: { name: string; sectorId?: string; aliases: { create: Array<{ aliasText: string }> } } }) => {
                const id = `r-${store.roles.length + 1}`;
                store.roles.push({ id, name: data.name, sectorId: data.sectorId ?? null });
                data.aliases.create.forEach(({ aliasText }) => store.aliases.push({ aliasText, canonicalPositionId: id }));
            }),
        },
        positionAlias: {
            findUnique: vi.fn(async ({ where }: { where: { aliasText: string } }) => {
                const alias = store.aliases.find((row) => row.aliasText === where.aliasText);
                return alias ? { ...alias, canonicalPosition: { name: roleName(alias.canonicalPositionId) } } : null;
            }),
            findFirst: vi.fn(async ({ where }: { where: { aliasText: { in: string[] } } }) => {
                const alias = store.aliases.find((row) => where.aliasText.in.includes(row.aliasText));
                return alias ? { canonicalPosition: { name: roleName(alias.canonicalPositionId) } } : null;
            }),
            create: vi.fn(async ({ data }: { data: AliasRow }) => {
                store.aliases.push({ ...data });
            }),
        },
        sector: {
            findFirst: vi.fn(async (args?: { where?: Partial<SectorRow> }) => {
                const where = args?.where ?? {};
                return (
                    store.sectors.find(
                        (sector) =>
                            (where.name === undefined || sector.name === where.name) &&
                            (where.isActive === undefined || sector.isActive === where.isActive)
                    ) ?? null
                );
            }),
        },
    };
});

vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@/lib/auth-guards", () => guards);

import { assignTitlePhrase, createRole, getRolesQueue, reclassifyPendingTitles } from "./roles-actions";

// Lo que revisa, como mucho, una llamada: lo que falte se pide con el cursor
const MAX_PER_CALL = 5_000;

const application = (id: string) => store.applications.find((row) => row.id === id)!;

function addApplications(count: number, jobTitle: string | ((index: number) => string), extra: Partial<ApplicationRow> = {}) {
    for (let index = 0; index < count; index++) {
        store.applications.push({
            // Con ceros a la izquierda: el orden alfabético de los ids es el de carga
            id: `a-${String(store.applications.length + 1).padStart(6, "0")}`,
            jobTitle: typeof jobTitle === "string" ? jobTitle : jobTitle(index),
            profileId: "p-1",
            canonicalPositionId: null,
            seniority: null,
            ...extra,
        });
    }
}

beforeEach(() => {
    vi.clearAllMocks();
    guards.isAdminSession.mockResolvedValue(true);
    store.applications = [];
    store.roles = [
        { id: "r-frontend", name: "Frontend Developer", sectorId: "s-it" },
        { id: "r-platform", name: "Platform Engineer", sectorId: "s-it" },
        { id: "r-otros", name: "Otros", sectorId: "s-it" },
    ];
    store.aliases = [{ aliasText: "frontenddeveloper", canonicalPositionId: "r-frontend" }];
    store.sectors = [{ id: "s-it", name: SEED_SECTOR, isActive: true }];
});

describe("solo para administradores", () => {
    it("ninguna acción corre sin sesión de admin", async () => {
        guards.isAdminSession.mockResolvedValue(false);
        addApplications(1, "Frontend Developer");

        await expect(getRolesQueue()).rejects.toThrow("Forbidden");
        await expect(reclassifyPendingTitles()).rejects.toThrow("Forbidden");
        await expect(assignTitlePhrase({ phrase: "platform engineer", roleId: "r-platform" })).rejects.toThrow("Forbidden");
        await expect(createRole({ name: "Growth Engineer", phrase: "growth engineer" })).rejects.toThrow("Forbidden");

        expect(application("a-000001").canonicalPositionId).toBeNull();
        expect(store.roles).toHaveLength(3);
    });
});

describe("reclasificar por tandas", () => {
    it("una llamada revisa un tope de postulaciones y devuelve desde dónde seguir", async () => {
        addApplications(MAX_PER_CALL + 700, "Frontend Developer");

        const first = await reclassifyPendingTitles();

        expect(first).toEqual({
            ok: true,
            data: { reclassified: MAX_PER_CALL, nextCursor: `a-${String(MAX_PER_CALL).padStart(6, "0")}` },
        });
        // Ni la lectura ni el UPDATE llevan todas las pendientes de una vez
        for (const [args] of db.jobApplication.findMany.mock.calls) {
            expect(args.take).toBeGreaterThan(0);
            expect(args.take).toBeLessThanOrEqual(1_000);
        }
        for (const [args] of db.jobApplication.updateMany.mock.calls) {
            expect(args.where.id.in.length).toBeLessThanOrEqual(1_000);
        }

        const second = await reclassifyPendingTitles({ after: first.ok ? first.data.nextCursor ?? undefined : undefined });

        expect(second).toEqual({ ok: true, data: { reclassified: 700, nextCursor: null } });
        expect(store.applications.every((row) => row.canonicalPositionId === "r-frontend")).toBe(true);
    });

    it("las que el diccionario no reconoce no frenan el avance: el cursor las deja atrás", async () => {
        addApplications(MAX_PER_CALL, (index) => `Qwerty Zxcvb ${index}`);
        addApplications(3, "Frontend Developer");

        const first = await reclassifyPendingTitles();
        expect(first).toMatchObject({ ok: true, data: { reclassified: 0 } });
        const cursor = first.ok ? first.data.nextCursor : null;
        expect(cursor).not.toBeNull();

        const second = await reclassifyPendingTitles({ after: cursor! });
        expect(second).toEqual({ ok: true, data: { reclassified: 3, nextCursor: null } });
    });

    it("con pocas pendientes termina en una llamada y no deja cursor", async () => {
        addApplications(2, "Frontend Developer");
        addApplications(1, "Qwerty Zxcvb");

        expect(await reclassifyPendingTitles()).toEqual({ ok: true, data: { reclassified: 2, nextCursor: null } });
    });

    it("rechaza un cursor que no es un texto corto, sin leer nada", async () => {
        addApplications(1, "Frontend Developer");

        for (const after of [123, { gt: "" }, "", "x".repeat(200)]) {
            const result = await reclassifyPendingTitles({ after } as never);
            expect(result).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
        expect(db.jobApplication.findMany).not.toHaveBeenCalled();
        expect(application("a-000001").canonicalPositionId).toBeNull();
    });

    it("asignar una frase también reclasifica por tandas y devuelve el cursor", async () => {
        addApplications(MAX_PER_CALL + 1, "Platform Engineer");

        const result = await assignTitlePhrase({ phrase: "platform engineer", roleId: "r-platform" });

        expect(result).toEqual({
            ok: true,
            data: { reclassified: MAX_PER_CALL, nextCursor: `a-${String(MAX_PER_CALL).padStart(6, "0")}` },
        });
    });
});

describe("el nivel guardado", () => {
    it("se conserva cuando el título no dice el nivel", async () => {
        // Cargada desde "Agregar oferta": el nivel lo dedujo la IA y el título no lo nombra
        addApplications(1, "Platform Engineer", { seniority: "SENIOR" });

        await assignTitlePhrase({ phrase: "platform engineer", roleId: "r-platform" });

        expect(application("a-000001")).toMatchObject({ canonicalPositionId: "r-platform", seniority: "SENIOR" });
    });

    it("lo reemplaza el del título cuando el título lo dice", async () => {
        addApplications(1, "Junior Platform Engineer", { seniority: "SENIOR" });
        addApplications(1, "Senior Platform Engineer");

        await assignTitlePhrase({ phrase: "platform engineer", roleId: "r-platform" });

        expect(application("a-000001")).toMatchObject({ canonicalPositionId: "r-platform", seniority: "JUNIOR" });
        expect(application("a-000002")).toMatchObject({ canonicalPositionId: "r-platform", seniority: "SENIOR" });
    });
});

describe("la cola de títulos sin rol", () => {
    it("agrupa los títulos que no reconoce y cuenta aparte los que ya sabe clasificar", async () => {
        addApplications(2, "Senior Growth Hacker");
        addApplications(1, "Growth Hacker");
        addApplications(4, "Frontend Developer");
        addApplications(1, "Frontend Developer", { canonicalPositionId: "r-frontend" });

        const queue = await getRolesQueue();

        expect(queue.pending).toEqual([
            { core: "growth hacker", count: 3, examples: ["Senior Growth Hacker", "Growth Hacker"] },
        ]);
        expect(queue).toMatchObject({
            pendingGroups: 1,
            pendingApplications: 7,
            totalApplications: 8,
            reclassifiable: 4,
            partial: false,
        });
    });

    it("lee un máximo de títulos y avisa cuando la cola es más larga", async () => {
        addApplications(MAX_PER_CALL + 5, (index) => `Qwerty Zxcvb ${index}`);

        const queue = await getRolesQueue();

        expect(queue.partial).toBe(true);
        expect(queue.pendingGroups).toBeLessThanOrEqual(MAX_PER_CALL);
        expect(queue.pending).toHaveLength(50);
        // El total de pendientes se cuenta en la base: no depende de lo que se leyó
        expect(queue.pendingApplications).toBe(MAX_PER_CALL + 5);
    });

    it("una cuenta que repite un título no pasa adelante de los títulos que comparten varias", async () => {
        addApplications(400, "Zzz Wizard", { profileId: "p-ruido" });
        for (let profile = 0; profile < 12; profile++) {
            addApplications(1, "Growth Hacker", { profileId: `p-${profile}` });
        }

        const queue = await getRolesQueue();

        // Las postulaciones que se muestran son las reales; el orden limita lo que suma cada perfil
        expect(queue.pending.map((group) => [group.core, group.count])).toEqual([
            ["growth hacker", 12],
            ["zzz wizard", 400],
        ]);
    });
});

describe("crear un rol", () => {
    it("lo asocia al sector de la semilla aunque haya otros sectores", async () => {
        store.sectors = [
            { id: "s-marketing", name: "Marketing", isActive: true },
            { id: "s-it", name: SEED_SECTOR, isActive: true },
        ];

        const result = await createRole({ name: "Growth Engineer", phrase: "growth engineer" });

        expect(result).toMatchObject({ ok: true });
        expect(store.roles.find((role) => role.name === "Growth Engineer")).toMatchObject({ sectorId: "s-it" });
    });

    it("no usa un sector desactivado", async () => {
        store.sectors = [{ id: "s-it", name: SEED_SECTOR, isActive: false }];

        await createRole({ name: "Growth Engineer", phrase: "growth engineer" });

        expect(store.roles.find((role) => role.name === "Growth Engineer")).toMatchObject({ sectorId: null });
    });
});
