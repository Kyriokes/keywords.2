import zlib from "node:zlib";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    auth: vi.fn(),
    isRateLimitedShared: vi.fn(),
    extractRawText: vi.fn(),
}));

vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/rateLimit", () => ({ isRateLimitedShared: mocks.isRateLimitedShared }));
vi.mock("@/lib/keywords/dictionary", () => ({ detectKeywords: vi.fn(async () => [{ name: "React" }]) }));
vi.mock("mammoth", () => ({ default: { extractRawText: mocks.extractRawText } }));

import { maxDuration, POST } from "./route";

/** Zip mínimo de una sola entrada comprimida, armado en memoria */
function zipWith(name: string, content: Buffer): Buffer {
    const data = zlib.deflateRawSync(content);
    const fileName = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(fileName.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(fileName.length, 28);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 8);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(central.length + fileName.length, 12);
    end.writeUInt32LE(local.length + fileName.length + data.length, 16);
    return Buffer.concat([local, fileName, data, central, fileName, end]);
}

function upload(content: Buffer, name = "cv.docx") {
    const form = new FormData();
    form.append("file", new File([new Uint8Array(content)], name));
    return new NextRequest("http://localhost/api/parse-cv", { method: "POST", body: form });
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({ user: { id: "user-1" } });
    mocks.isRateLimitedShared.mockResolvedValue(false);
    mocks.extractRawText.mockResolvedValue({ value: "Desarrollador React" });
});

describe("POST /api/parse-cv", () => {
    it("declara un tiempo máximo acotado", () => {
        expect(maxDuration).toBeLessThanOrEqual(60);
    });

    it("rechaza un DOCX bomba con 400 y sin dárselo a mammoth", async () => {
        const bomb = zipWith("word/document.xml", Buffer.alloc(200 * 1024 * 1024));
        expect(bomb.length).toBeLessThan(1024 * 1024);

        const response = await POST(upload(bomb));

        expect(response.status).toBe(400);
        expect((await response.json()).error).toMatch(/demasiado grande/);
        expect(mocks.extractRawText).not.toHaveBeenCalled();
    });

    it("rechaza con 400 un .docx que no es un zip", async () => {
        const response = await POST(upload(Buffer.from("no soy un docx")));

        expect(response.status).toBe(400);
        expect(mocks.extractRawText).not.toHaveBeenCalled();
    });

    it("lee un DOCX chico", async () => {
        const response = await POST(upload(zipWith("word/document.xml", Buffer.from("<w:document/>"))));

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ text: "Desarrollador React", keywords: ["React"] });
        expect(mocks.extractRawText).toHaveBeenCalledTimes(1);
    });

    it("usa el límite compartido entre instancias, por usuario", async () => {
        mocks.isRateLimitedShared.mockResolvedValue(true);

        const response = await POST(upload(Buffer.from("x")));

        expect(response.status).toBe(429);
        expect(mocks.isRateLimitedShared).toHaveBeenCalledWith("parse-cv:user-1", 10, 60_000);
    });
});
