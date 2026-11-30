import { describe, expect, it } from "vitest";
import {
  proxyPublicStorageReferences,
  proxyPublicStorageUrl,
} from "@/lib/installStoragePublicUrlProxy";

describe("public storage split route", () => {
  it("routes public object and transformed image reads through api2", () => {
    expect(
      proxyPublicStorageUrl(
        "https://api3.tarusin.pro/storage/v1/object/public/media/photo.png?download=1",
      ),
    ).toBe(
      "https://api2.tarusin.pro/storage/v1/object/public/media/photo.png?download=1",
    );
    expect(
      proxyPublicStorageUrl(
        "https://example.supabase.co/storage/v1/render/image/public/media/photo.png?width=480",
      ),
    ).toBe(
      "https://api2.tarusin.pro/storage/v1/render/image/public/media/photo.png?width=480",
    );
  });

  it("keeps uploads, private objects, auth and API calls on api3", () => {
    const urls = [
      "https://api3.tarusin.pro/storage/v1/object/media/private.zip",
      "https://api3.tarusin.pro/auth/v1/health",
      "https://api3.tarusin.pro/rest/v1/disease_articles",
      "https://api3.tarusin.pro/functions/v1/ai-chat",
    ];
    for (const url of urls) expect(proxyPublicStorageUrl(url)).toBe(url);
  });

  it("rewrites public storage references embedded in article HTML and Markdown", () => {
    const content = [
      '<img src="https://api3.tarusin.pro/storage/v1/object/public/media/a.png">',
      "![b](https://example.supabase.co/storage/v1/render/image/public/media/b.png?width=640)",
      "https://api3.tarusin.pro/storage/v1/object/private/c.pdf",
    ].join("\n");

    const result = proxyPublicStorageReferences(content);
    expect(result).toContain(
      'src="https://api2.tarusin.pro/storage/v1/object/public/media/a.png"',
    );
    expect(result).toContain(
      "https://api2.tarusin.pro/storage/v1/render/image/public/media/b.png?width=640",
    );
    expect(result).toContain(
      "https://api3.tarusin.pro/storage/v1/object/private/c.pdf",
    );
  });
});
