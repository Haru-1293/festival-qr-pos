import { Link } from "react-router-dom";

/** ページ下部の小さなリンク(サードパーティライセンス) */
export function SiteFooter() {
  return (
    <p className="py-4 text-center text-xs text-muted-foreground">
      <Link to="/licenses" className="underline">
        サードパーティライセンス
      </Link>
    </p>
  );
}
