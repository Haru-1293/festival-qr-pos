import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const NONE = "none";
const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, "0"));

/**
 * 時刻の選択(「HH:MM」。空は指定なし)。ブラウザ標準の時刻入力は見た目が端末ごとに違うので、Select を2つ並べて使う。
 * 分は5分刻み(5分刻みでない値が入っていれば、その分も選べる)。
 */
export function TimeSelect({ value, onChange, label, className }: { value: string; onChange: (v: string) => void; label: string; className?: string }) {
  const [h, m] = value ? value.split(":") : [NONE, NONE];
  const minutes = m && m !== NONE && !MINUTES.includes(m) ? [...MINUTES, m].sort() : MINUTES;
  const set = (nh: string, nm: string) => onChange(nh === NONE ? "" : `${nh}:${nm === NONE ? "00" : nm}`);
  return (
    <div className={cn("flex items-center gap-1", className)} role="group" aria-label={label}>
      <Select value={h} onValueChange={(v) => set(v, m ?? NONE)}>
        <SelectTrigger className="h-10 w-[4.75rem]" aria-label={`${label}(時)`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-h-64">
          <SelectItem value={NONE}>--</SelectItem>
          {HOURS.map((x) => (
            <SelectItem key={x} value={x}>
              {x}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span aria-hidden>:</span>
      <Select value={m ?? NONE} onValueChange={(v) => set(h === NONE ? "00" : h, v)} disabled={h === NONE}>
        <SelectTrigger className="h-10 w-[4.75rem]" aria-label={`${label}(分)`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-h-64">
          {minutes.map((x) => (
            <SelectItem key={x} value={x}>
              {x}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
