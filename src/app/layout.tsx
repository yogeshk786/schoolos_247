import type { Metadata } from "next";
import { Anek_Devanagari, Anek_Latin } from "next/font/google";
import "./globals.css";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";

// One family for both scripts parents read: Anek Latin, and Anek Devanagari for Hindi.
const anek = Anek_Latin({ subsets: ["latin", "latin-ext"], axes: ["wdth"], variable: "--font-anek", display: "swap" });
const anekHindi = Anek_Devanagari({ subsets: ["devanagari"], variable: "--font-anek-hi", display: "swap", preload: false });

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
    <html lang="en" className={`${anek.variable} ${anekHindi.variable}`}>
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
      </body>
    </html>
  );
}
