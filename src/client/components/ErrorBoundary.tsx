import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** 画面の描画や読み込みで失敗したとき、真っ白にせず「再読み込み」を出す */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error("画面の表示に失敗しました", error);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-3 p-8 text-center">
        <p className="text-base font-bold">画面を表示できませんでした</p>
        <p className="text-sm text-muted-foreground">通信が不安定だったか、アプリが更新された可能性があります。再読み込みしてください。</p>
        <div className="flex gap-2">
          <Button onClick={() => window.location.reload()}>再読み込み</Button>
        </div>
      </div>
    );
  }
}
