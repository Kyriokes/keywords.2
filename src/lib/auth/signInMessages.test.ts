import { describe, expect, it } from "vitest";
import { signInErrorMessage } from "./signInMessages";
import { SIGN_IN_DENIALS } from "./signInPolicy";

const generic = signInErrorMessage("algo-que-no-existe");

describe("signInErrorMessage", () => {
    it("cada rechazo propio del ingreso tiene su explicación", () => {
        for (const reason of SIGN_IN_DENIALS) {
            const message = signInErrorMessage(reason);
            expect(message.title, reason).toBeTruthy();
            expect(message.description, reason).toBeTruthy();
            if (reason !== "oauth_unsupported") expect(message, reason).not.toEqual(generic);
        }
    });

    it("explica los errores que Auth.js manda al login", () => {
        expect(signInErrorMessage("OAuthAccountNotLinked")).toEqual(signInErrorMessage("oauth_email_in_use"));
        expect(signInErrorMessage("OAuthCallbackError").description).toMatch(/de nuevo/);
        expect(signInErrorMessage("OAuthCallbackError")).not.toEqual(generic);
        expect(signInErrorMessage("AccessDenied")).not.toEqual(generic);
    });

    it("un código desconocido o vacío cae en el mensaje general, también si coincide con algo heredado", () => {
        for (const code of [undefined, "", "Configuration", "constructor", "toString", "__proto__"]) {
            expect(signInErrorMessage(code), String(code)).toEqual(generic);
        }
        expect(generic.title).toBe("No pudimos iniciar sesión");
    });
});
