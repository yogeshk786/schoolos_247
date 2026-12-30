import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import AfterLoad from "@/components/AfterLoad";

// Anek Latin cut down to the letters and weights this site uses, with the rupee sign in a tiny file of its own.
// Hindi uses the reader's own font: every phone and computer has a good one, and a web font for it weighs 250 KB.
const anek = localFont({ src: "../fonts/anek-latin.woff2", weight: "400 800", variable: "--font-anek", display: "swap" });
const rupee = localFont({
  src: "../fonts/anek-rupee.woff2",
  weight: "400 800",
  variable: "--font-rupee",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+20B9" }],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://school247.in"),
  title: {
    default: "School247 — The AI Operations Layer for Schools",
    template: "%s | School247",
  },
  description:
    "School247 brings school administration, parent communication, attendance and everyday workflows together in one intelligent platform. Book a live demo today.",
  keywords: [
    "school management software",
    "school ERP India",
    "parent teacher communication app",
    "school attendance software",
    "school operations platform",
    "AI school management",
    "school SaaS India",
    "School247",
    "School 247",
    "School 24/7",
  ],
  authors: [{ name: "School247" }],
  creator: "School247",
  openGraph: {
    type: "website",
    locale: "en_IN",
    url: "https://school247.in",
    siteName: "School247",
    title: "School247 — The AI Operations Layer for Schools",
    description:
      "Run your school smarter. Not harder. One platform to simplify school operations, connect parents and teachers, and automate everyday administrative work.",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "School247 — The AI Operations Layer for Schools",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "School247 — The AI Operations Layer for Schools",
    description: "Run your school smarter. Not harder.",
    images: ["/og-image.png"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true },
  },
  icons: {
    icon: "/favicon.ico",
    apple: "/apple-touch-icon.png",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${anek.variable} ${rupee.variable}`}>
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "SoftwareApplication",
              name: "School247",
              description:
                "The AI Operations Layer for Schools — connecting school operations, parents and teachers through intelligent workflows.",
              url: "https://school247.in",
              applicationCategory: "BusinessApplication",
              operatingSystem: "Web, Android",
              offers: { "@type": "Offer", price: "0", priceCurrency: "INR" },
              provider: {
                "@type": "Organization",
                name: "School247",
                url: "https://school247.in",
              },
            }),
          }}
        />
      </head>
      <body>
        <Navbar />
        <main>{children}</main>
        <Footer />
        <AfterLoad />
      </body>
    </html>
  );
}
