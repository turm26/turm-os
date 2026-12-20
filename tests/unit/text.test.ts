import { describe, expect, it } from "vitest";
import { clientForAddress, domainOf, isIsoDate, parseDomains, todayInZone } from "@/domain/text";

describe("dominios", () => {
  it("limpia la lista escrita a mano", () => {
    expect(parseDomains("Acme.com, @acme.com.ar\nwww.acme.com  no-es-dominio https://otra.com/x")).toEqual(["acme.com", "acme.com.ar", "otra.com"]);
  });

  it("saca el dominio de una dirección con nombre", () => {
    expect(domainOf("Ana Pérez <Ana@Ventas.Acme.com>")).toBe("ventas.acme.com");
    expect(domainOf("sin arroba")).toBeNull();
  });

  it("reconoce al cliente por dominio o subdominio, y no adivina si hay dos", () => {
    const clients = [
      { id: "a", domains: "acme.com" },
      { id: "b", domains: "beta.com\ncompartido.com" },
      { id: "c", domains: "compartido.com" },
    ];
    expect(clientForAddress("x@ventas.acme.com", clients)).toBe("a");
    expect(clientForAddress("x@beta.com", clients)).toBe("b");
    expect(clientForAddress("x@compartido.com", clients)).toBeNull();
    expect(clientForAddress("x@gmail.com", clients)).toBeNull();
    expect(clientForAddress("x@noacme.com", clients)).toBeNull();
  });
});

describe("fechas", () => {
  it("valida fechas reales", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
  });

  it("calcula hoy en la zona de Buenos Aires", () => {
    expect(todayInZone("America/Argentina/Buenos_Aires", new Date("2026-12-20T02:00:00Z"))).toBe("2026-12-19");
  });
});
