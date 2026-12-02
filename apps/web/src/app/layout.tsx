import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import { CopilotKit } from "@copilotkit/react-core";
import "@copilotkit/react-ui/styles.css";
import "./globals.css";
import { THEME_COLORS, THEME_INIT_SCRIPT } from "@/lib/theme";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const spaceGrotesk = Space_Grotesk({ subsets: ["latin"], variable: "--font-space-grotesk", display: "swap" });
const jetbrainsMono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains", display: "swap" });

export const metadata: Metadata = {
  title: "Definitive.AI",
  description: "Next-gen agentic assistant with live search, rich answers and voice input.",
  appleWebApp: { capable: true, title: "Definitive.AI", statusBarStyle: "black-translucent" },
};

// viewport-fit=cover enables safe-area insets (iPhone notch / home bar);
// Keyboard handling is done by useViewportHeight (visualViewport), which works in Safari too.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: THEME_COLORS.dark,
  colorScheme: "dark light",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning: the pre-paint theme script adds the light/dark class to <html>.
    <html lang="en" className={`${inter.variable} ${spaceGrotesk.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <CopilotKit runtimeUrl="/api/copilotkit" agent="starterAgent" showDevConsole={false} enableInspector={false}>
          {children}
        </CopilotKit>
      </body>
    </html>
  );
}
