import { PageSkeleton } from "@/components/ui/skeleton";
import { MapPin } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { ReceptionPlaceDto, ReceptionSummary } from "@shared/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, getReceptionPlace, setReceptionPlace } from "@/lib/api";

/**
 * 受付の場所を決める入口。
 *  - 場所が1つだけなら何も出さない(選択画面なし)
 *  - 複数あるときは、この端末で選んだ場所を覚える。アカウントには紐づけないので、別の受付へ移ったら「場所を変える」だけでよい
 * 場所を変えると中の画面を作り直し、その場所の現金の状況を読み込み直す。
 */
export function PlaceGate({ children }: { children: ReactNode }) {
  const [places, setPlaces] = useState<ReceptionPlaceDto[] | null>(null);
  const [placeId, setPlaceId] = useState<string | null>(getReceptionPlace());
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    api<ReceptionSummary>("/reception/summary")
      .then((s) => setPlaces(s.places))
      .catch(() => setError("受付の場所を読み込めませんでした"));
  }, []);
  useEffect(load, [load]);

  if (error)
    return (
      <div className="flex flex-col items-center gap-2 p-6 text-center text-sm text-muted-foreground">
        <p>{error}</p>
        <Button variant="outline" size="sm" onClick={load}>
          再読み込み
        </Button>
      </div>
    );
  if (!places) return <PageSkeleton />;
  if (places.length <= 1) return <>{children}</>;

  const current = places.find((p) => p.id === placeId) ?? null;
  const choose = (id: string | null) => {
    setReceptionPlace(id);
    setPlaceId(id);
  };

  if (!current) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MapPin className="size-5" /> どの受付ですか?
          </CardTitle>
          <CardDescription>現金の記録と締めは、受付の場所ごとになります。この端末で使う場所を選んでください(あとから変えられます)。</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2">
          {places.map((p) => (
            <Button key={p.id} size="lg" variant="outline" className="justify-start text-base" onClick={() => choose(p.id)}>
              {p.name}
            </Button>
          ))}
        </CardContent>
      </Card>
    );
  }
  return (
    <>
      <div className="mb-3 flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm">
        <MapPin className="size-4 shrink-0 text-primary" />
        <span className="min-w-0 flex-1 truncate">
          受付の場所: <b>{current.name}</b>
        </span>
        <Button size="sm" variant="outline" onClick={() => choose(null)}>
          場所を変える
        </Button>
      </div>
      <div key={current.id}>{children}</div>
    </>
  );
}
