"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  approveKeyword,
  blockKeyword,
  deleteKeywordAlias,
  getKeywordAliases,
  searchDictionaryEntries,
  unapproveKeyword,
  unblockKeyword,
  updateKeyword,
  type DictionaryEntry,
  type KeywordAliasInfo,
} from "@/actions/dictionary-actions";
import { CATEGORY_LABELS, KEYWORD_CATEGORIES, type KeywordCategory } from "@/lib/keywords/categories";
import { exactSpelling } from "@/lib/keywords/core";

export function DictionaryEditor() {
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<DictionaryEntry[]>([]);
  const [searched, setSearched] = useState(false);
  // Si el usuario sigue escribiendo, solo cuenta la respuesta de la última búsqueda
  const latestSearch = useRef(0);

  const search = async (value: string) => {
    setQuery(value);
    const searchId = ++latestSearch.current;
    try {
      const results = await searchDictionaryEntries(value);
      if (searchId !== latestSearch.current) return;
      setEntries(results);
      setSearched(value.trim().length >= 2);
    } catch {
      if (searchId === latestSearch.current) toast.error("No se pudo buscar en el diccionario.");
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Entradas del diccionario</CardTitle>
        <CardDescription>
          Buscá una entrada para cambiarle el nombre, la categoría o los alias, para sacarla del diccionario o
          bloquearla, o para desbloquear un término o volver a aprobar uno que sacaste.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Input
          type="search"
          value={query}
          onChange={(event) => search(event.target.value)}
          placeholder="Buscar por nombre o alias"
          aria-label="Buscar entradas del diccionario"
          className="max-w-sm"
        />

        {entries.length > 0 ? (
          <ul className="divide-y border-y">
            {entries.map((entry) => (
              <EntryRow key={entry.id} entry={entry} onChanged={() => search(query)} />
            ))}
          </ul>
        ) : (
          searched && <p className="text-sm text-muted-foreground">Ninguna entrada coincide con esa búsqueda.</p>
        )}
      </CardContent>
    </Card>
  );
}

export function EntryRow({ entry, onChanged }: { entry: DictionaryEntry; onChanged: () => void }) {
  const [name, setName] = useState(entry.name);
  const [category, setCategory] = useState<KeywordCategory>(entry.category);
  const [exact, setExact] = useState(entry.exact);
  // null mientras la lista de alias está cerrada
  const [aliases, setAliases] = useState<KeywordAliasInfo[] | null>(null);
  const [busy, setBusy] = useState(false);

  // La escritura exacta solo se puede pedir para un nombre de una sola palabra
  const exactName = exactSpelling(name);
  const useExact = exact && exactName !== null;
  const hasChanges = name.trim() !== entry.name || category !== entry.category || useExact !== entry.exact;

  const loadAliases = async () => {
    try {
      setAliases(await getKeywordAliases(entry.id));
    } catch {
      toast.error("No se pudieron cargar los alias.");
    }
  };

  const run = async (action: ReturnType<typeof updateKeyword>, done: string) => {
    setBusy(true);
    try {
      const result = await action;
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(done);
      onChanged();
      // Renombrar suma un alias y cambiar la escritura lo modifica: la lista abierta se vuelve a leer
      if (aliases) await loadAliases();
    } catch {
      toast.error("No se pudo guardar el cambio.");
    } finally {
      setBusy(false);
    }
  };

  const removeAlias = async (alias: KeywordAliasInfo) => {
    setBusy(true);
    try {
      const result = await deleteKeywordAlias({ keywordId: entry.id, aliasId: alias.id });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(`"${alias.text}" ya no cuenta como ${entry.name}`);
      setAliases((previous) => previous && previous.filter((item) => item.id !== alias.id));
      onChanged();
    } catch {
      toast.error("No se pudo borrar el alias.");
    } finally {
      setBusy(false);
    }
  };

  const usage = `${entry.applications === 1 ? "La pide 1 postulación" : `La piden ${entry.applications} postulaciones`}, ${
    entry.aliases === 1 ? "1 alias" : `${entry.aliases} alias`
  }`;

  if (entry.blocked) {
    return (
      <li className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 font-medium">
            <span className="truncate">{entry.name}</span>
            <Badge variant="outline" className="shrink-0 font-normal text-muted-foreground">Bloqueada</Badge>
          </div>
          <p className="text-xs text-muted-foreground">{usage}</p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => run(unblockKeyword(entry.id), `${entry.name} vuelve a contar en las métricas`)}
        >
          Desbloquear
        </Button>
      </li>
    );
  }

  // Desaprobada por un admin: fuera del diccionario, pero se puede volver a aprobar o bloquear desde acá
  if (entry.unapproved) {
    return (
      <li className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 font-medium">
            <span className="truncate">{entry.name}</span>
            <Badge variant="outline" className="shrink-0 font-normal text-muted-foreground">Desaprobada</Badge>
          </div>
          <p className="text-xs text-muted-foreground">{usage}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => run(
              approveKeyword({ id: entry.id, displayName: entry.name, category: entry.category, ...(entry.exact ? { exact: true } : {}) }),
              `${entry.name} volvió al diccionario`
            )}
          >
            Volver a aprobar
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            disabled={busy}
            onClick={() => run(blockKeyword(entry.id), `${entry.name} dejó de contar en las métricas`)}
          >
            Bloquear
          </Button>
        </div>
      </li>
    );
  }

  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-label={`Nombre visible de ${entry.name}`}
            className="h-8 w-56"
            disabled={busy}
          />
          <Select value={category} onValueChange={(value) => setCategory(value as KeywordCategory)} disabled={busy}>
            <SelectTrigger className="h-8 w-52" aria-label={`Categoría de ${entry.name}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {KEYWORD_CATEGORIES.map((item) => (
                <SelectItem key={item} value={item}>
                  {CATEGORY_LABELS[item]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground">{usage}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={busy || !hasChanges || !name.trim()}
            onClick={() => run(
              // Sin una sola palabra no hay escritura que exigir: la del alias queda como estaba
              updateKeyword({ id: entry.id, displayName: name, category, ...(exactName ? { exact: useExact } : {}) }),
              `${name.trim()} se actualizó`
            )}
          >
            Guardar
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            aria-expanded={aliases !== null}
            onClick={() => (aliases ? setAliases(null) : loadAliases())}
          >
            {aliases ? "Ocultar alias" : "Ver alias"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            disabled={busy}
            onClick={() => run(unapproveKeyword(entry.id), `${entry.name} salió del diccionario`)}
          >
            Desaprobar
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            disabled={busy}
            onClick={() => run(blockKeyword(entry.id), `${entry.name} dejó de contar en las métricas`)}
          >
            Bloquear
          </Button>
        </div>
      </div>

      <label className={`flex items-center gap-2 text-xs text-muted-foreground ${exactName ? "cursor-pointer" : "opacity-60"}`}>
        <input
          type="checkbox"
          className="size-4 accent-primary"
          checked={useExact}
          disabled={busy || !exactName}
          onChange={(event) => setExact(event.target.checked)}
        />
        Solo cuenta escrita exactamente así (para nombres de una palabra que también son palabras comunes)
      </label>

      {aliases && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">Alias:</span>
          {aliases.map((alias) => (
            <Badge key={alias.id} variant="outline" className="gap-1.5 font-normal">
              {alias.text}
              {alias.exact && <span className="text-muted-foreground">exacta</span>}
              {alias.isName ? (
                <span className="text-muted-foreground">nombre</span>
              ) : (
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground disabled:opacity-50"
                  disabled={busy}
                  aria-label={`Quitar el alias ${alias.text} de ${entry.name}`}
                  onClick={() => removeAlias(alias)}
                >
                  Quitar
                </button>
              )}
            </Badge>
          ))}
        </div>
      )}
    </li>
  );
}
