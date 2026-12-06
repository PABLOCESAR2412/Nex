import { useEffect, useState } from "react";
import { loginFn, registerFn, registrationOpenFn } from "../lib/auth";
import { safeInternalDestination } from "../lib/safe-next";

export function LoginPage() {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [registrationOpen, setRegistrationOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    registrationOpenFn()
      .then((result) => { if (!cancelled) setRegistrationOpen(result?.open === true); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      let passwordChangeRequired = false;
      if (mode === "register") {
        await registerFn({ data: { email, password, name } });
      } else {
        const result = await loginFn({ data: { email, password } });
        passwordChangeRequired = result.passwordChangeRequired;
      }
      const requestedPath = new URLSearchParams(window.location.search).get("next");
      const destination = safeInternalDestination(requestedPath, window.location.origin);
      if (passwordChangeRequired) {
        window.location.replace(`/password?next=${encodeURIComponent(destination)}`);
      } else {
        window.location.replace(destination);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo iniciar sesión.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth-page">
      <form className="auth-card" onSubmit={submit}>
        <h1>{mode === "login" ? "Iniciar sesión" : "Crear cuenta"}</h1>
        <p className="auth-subtitle">Accede a tu estudio Nex.</p>
        {mode === "register" && (
          <label>
            <span>Nombre</span>
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
        <label>
          <span>Correo</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label>
          <span>Contraseña</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} />
        </label>
        {error && <p className="auth-error">{error}</p>}
        <button className="primary-button" type="submit" disabled={loading}>
          {loading ? "Procesando…" : mode === "login" ? "Entrar" : "Crear cuenta"}
        </button>
        {registrationOpen && (
          <button type="button" className="quiet-button" onClick={() => setMode(mode === "login" ? "register" : "login")}>
            {mode === "login" ? "¿No tienes cuenta? Regístrate" : "¿Ya tienes cuenta? Inicia sesión"}
          </button>
        )}
      </form>
    </main>
  );
}
