export {};

declare global {
  interface Window {
    luminaDesktop?: {
      isDesktop: boolean;
      platform: string;
      minimize: () => void;
      close: () => void;
      togglePin: () => Promise<boolean>;
      toggleMaximize: () => Promise<boolean>;
      dragStart: (x: number, y: number) => void;
      dragMove: (x: number, y: number) => void;
      dragEnd: () => void;
      copyText: (text: string) => Promise<boolean>;
    };
  }
}
