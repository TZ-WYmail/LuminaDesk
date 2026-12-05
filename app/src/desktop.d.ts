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
      enterCompact: () => void;
      exitCompact: () => void;
      setCompactExpanded: (expanded: boolean) => void;
      setClickThrough: (active: boolean) => void;
      onGhostToggle: (callback: () => void) => void;
      offGhostToggle: () => void;
      copyText: (text: string) => Promise<boolean>;
    };
  }
}
