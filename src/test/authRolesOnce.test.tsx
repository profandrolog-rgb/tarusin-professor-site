import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const { authEvents, roleQuery, signOut } = vi.hoisted(() => ({
  authEvents: { cb: null as null | ((event: string, session: unknown) => void) },
  roleQuery: { count: 0 },
  signOut: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: (cb: (event: string, session: unknown) => void) => {
        authEvents.cb = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      getSession: async () => ({ data: { session: null } }),
      signOut,
    },
    from: (table: string) => {
      if (table !== "user_roles") throw new Error(`unexpected table: ${table}`);
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        abortSignal: () => {
          roleQuery.count += 1;
          return Promise.resolve({ data: [{ role: "admin" }], error: null });
        },
      };
      return chain;
    },
  },
}));

vi.mock("@/lib/cascadeRoutes", () => ({ isProductionCascade: false }));
vi.mock("@/lib/backendEndpoints", () => ({
  FALLBACK_BASES: [],
  PRIMARY_BASE: null,
  runtimeBackendBase: "https://api2.test",
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { AuthProvider, useOptionalAuth } from "@/hooks/useAuth";

const CACHE_PREFIX = "auth_roles_v1:";

function Probe() {
  const auth = useOptionalAuth();
  return (
    <div data-testid="probe">
      {auth ? `${auth.loading ? "loading" : "ready"}:${auth.isAdmin ? "admin" : "none"}` : "none"}
    </div>
  );
}

const sessionOf = (id: string) => ({
  user: { id, email: `${id}@test.invalid` },
  access_token: "access",
  refresh_token: "refresh",
});

async function emit(event: string, session: unknown) {
  await act(async () => {
    authEvents.cb?.(event, session);
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function mount() {
  const view = render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}

beforeEach(() => {
  signOut.mockReset();
  sessionStorage.clear();
  roleQuery.count = 0;
  authEvents.cb = null;
});

afterEach(() => {
  cleanup();
});

describe("загрузка ролей: один запрос на вход", () => {
  it("делает ровно один запрос и не повторяет его при продлении входа", async () => {
    await mount();
    await emit("INITIAL_SESSION", sessionOf("u1"));
    expect(roleQuery.count).toBe(1);

    await emit("TOKEN_REFRESHED", sessionOf("u1"));
    await emit("TOKEN_REFRESHED", sessionOf("u1"));
    await emit("USER_UPDATED", sessionOf("u1"));
    expect(roleQuery.count).toBe(1);
  });

  it("не запрашивает роли заново, если они уже сохранены в браузере", async () => {
    sessionStorage.setItem(
      CACHE_PREFIX + "u1",
      JSON.stringify({ admin: true, editor: false, surgeon: false, parent: false }),
    );
    await mount();
    await emit("INITIAL_SESSION", sessionOf("u1"));
    expect(roleQuery.count).toBe(0);
    expect(document.querySelector("[data-testid=probe]")?.textContent).toBe("ready:admin");
  });

  it("запрашивает роли заново после выхода и нового входа", async () => {
    await mount();
    await emit("INITIAL_SESSION", sessionOf("u1"));
    expect(roleQuery.count).toBe(1);

    await emit("SIGNED_OUT", null);
    expect(roleQuery.count).toBe(1);

    await emit("INITIAL_SESSION", sessionOf("u1"));
    expect(roleQuery.count).toBe(2);
  });

  it("запрашивает роли при входе под другой учётной записью", async () => {
    await mount();
    await emit("INITIAL_SESSION", sessionOf("u1"));
    await emit("TOKEN_REFRESHED", sessionOf("u1"));
    expect(roleQuery.count).toBe(1);

    await emit("SIGNED_OUT", null);
    await emit("INITIAL_SESSION", sessionOf("u2"));
    expect(roleQuery.count).toBe(2);
  });
});

describe("выход", () => {
  it("завершает вход только на этом устройстве", async () => {
    function SignOutProbe() {
      const auth = useOptionalAuth();
      return <button onClick={() => void auth?.signOut()}>Выйти</button>;
    }
    render(<AuthProvider><SignOutProbe /></AuthProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Выйти" }));
    await act(async () => { await Promise.resolve(); });
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  });
});
