import type { Metadata, Viewport } from 'next';
import './globals.css';

export const viewport: Viewport = {
  themeColor: '#121212',
  width: 'device-width',
  initialScale: 1,
};

export const metadata: Metadata = {
  title: 'Next Moves — World Dispatch',
  description:
    'Daily international reporting and live market signal forecasts grounded in real world news sources.',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Next Moves',
  },
  icons: {
    icon: '/icon.svg',
    apple: '/apple-touch-icon.png',
  },
  openGraph: {
    title: 'Next Moves — World Dispatch',
    description:
      'Daily international reporting and live market signal forecasts grounded in real world news sources.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Next Moves — World Dispatch',
    description:
      'Daily international reporting and live market signal forecasts grounded in real world news sources.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body
        suppressHydrationWarning
        className="min-h-screen bg-[#F6F5F0] text-[#121212] font-sans antialiased selection:bg-[#E5E5E5] selection:text-[#121212]"
      >
        {children}
      </body>
    </html>
  );
}
