"use client";

import { LockKeyholeIcon, UserPlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { ErrorNote } from "@/components/game/status-note";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiSend, errorMessage } from "@/lib/fetcher";
import { cn } from "@/lib/utils";

type Mode = "login" | "register";

// keep in sync with MIN_PASSWORD_LENGTH in src/server/validate.ts
const MIN_PASSWORD_LENGTH = 8;

const COPY = {
  login: {
    title: "Přihlášení moderátora",
    description: "Přihlas se ke svým kvízům a spusť hru.",
    submit: "Přihlásit se",
    sending: "Přihlašuji…",
  },
  register: {
    title: "Nový účet",
    description: "Založ si účet a vytvářej vlastní kvízy.",
    submit: "Zaregistrovat se",
    sending: "Zakládám účet…",
  },
} as const;

export function LoginForm() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);

  const copy = COPY[mode];
  const isRegister = mode === "register";

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
  }

  function validate(): string | null {
    if (isRegister && name.trim() === "") return "Zadej své jméno.";
    if (email.trim() === "") return "Zadej e-mail.";
    if (password === "") return "Zadej heslo.";
    if (isRegister && [...password].length < MIN_PASSWORD_LENGTH) {
      return `Heslo musí mít alespoň ${MIN_PASSWORD_LENGTH} znaků.`;
    }
    return null;
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();

    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }

    setIsSending(true);
    setError(null);

    try {
      await apiSend(
        isRegister ? "/api/admin/register" : "/api/admin/login",
        isRegister ? { name, email, password } : { email, password },
      );
      setPassword("");
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsSending(false);
    }
  }

  const Icon = isRegister ? UserPlusIcon : LockKeyholeIcon;

  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-5">
      <Card>
        <CardHeader className="items-center">
          <span className="mb-1 flex size-14 items-center justify-center rounded-2xl bg-primary/20 text-primary">
            <Icon className="size-7" />
          </span>
          <CardTitle>{copy.title}</CardTitle>
          <CardDescription>{copy.description}</CardDescription>
        </CardHeader>

        <div
          role="tablist"
          aria-label="Přihlášení nebo registrace"
          className="grid grid-cols-2 gap-1 rounded-lg bg-sunken p-1"
        >
          {(["login", "register"] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={mode === option}
              onClick={() => switchMode(option)}
              className={cn(
                "rounded-md px-3 py-2 font-semibold text-sm transition-colors",
                mode === option
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {option === "login" ? "Přihlásit" : "Registrovat"}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {isRegister ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor="name">Jméno</Label>
              <Input
                id="name"
                name="name"
                autoComplete="name"
                maxLength={60}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setError(null);
                }}
              />
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <Label htmlFor="email">E-mail</Label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setError(null);
              }}
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="password">Heslo</Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete={isRegister ? "new-password" : "current-password"}
              value={password}
              aria-invalid={error ? true : undefined}
              onChange={(event) => {
                setPassword(event.target.value);
                setError(null);
              }}
            />
            {isRegister ? (
              <p className="text-muted-foreground text-xs">
                Alespoň {MIN_PASSWORD_LENGTH} znaků.
              </p>
            ) : null}
          </div>

          {error ? <ErrorNote message={error} /> : null}

          <Button type="submit" size="lg" disabled={isSending}>
            {isSending ? copy.sending : copy.submit}
          </Button>
        </form>
      </Card>
    </div>
  );
}
