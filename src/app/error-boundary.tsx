import { Component, type ReactNode } from 'react';

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="p-s6 max-w-[480px] mx-auto grid gap-s4 text-center">
        <h1 className="text-title">משהו השתבש</h1>
        <p>אפשר לטעון את העמוד מחדש. המידע שנשמר בשרת לא נפגע.</p>
        <button
          type="button"
          className="min-h-touch rounded-md bg-primary text-on-primary font-bold px-s4"
          onClick={() => window.location.reload()}
        >
          טעינה מחדש
        </button>
      </main>
    );
  }
}
