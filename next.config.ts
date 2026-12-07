import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /*
   * The resume fonts, for the routes that render PDFs on the server (the
   * Chrome extension's downloads). They read public/fonts from disk, which
   * isn't part of a function unless traced in.
   */
  outputFileTracingIncludes: {
    "/api/ext/apply": ["./public/fonts/**/*"],
    "/api/ext/record": ["./public/fonts/**/*"],
    "/api/resume-jobs/*/pdf": ["./public/fonts/**/*"],
    "/api/resume-jobs/\\[id\\]/pdf": ["./public/fonts/**/*"],
  },

  /*
   * The app moved from application.trueward.guru to tailor-app.trueward.guru.
   * Pages on the old address send people to the new one. /api does not move:
   * installed extensions, the desktop clock and pg_cron's queue runner still
   * call the old address, and none of them follow a redirect.
   */
  async redirects() {
    return [
      {
        source: "/:path((?!api(?:/|$)|_next/).*)",
        has: [{ type: "host", value: "application.trueward.guru" }],
        destination: "https://tailor-app.trueward.guru/:path",
        permanent: false,
      },
      // Chat notes moved to Trueward Admin, as each admin's Jobs.
      {
        source: "/dashboard/notes",
        destination: "https://admin.trueward.guru/jobs",
        permanent: false,
      },
      // Profiles are added, edited, set inactive and removed in Trueward
      // Admin; this app only lets people pick the active ones to work.
      {
        source: "/dashboard/profiles",
        destination: "https://admin.trueward.guru/profiles",
        permanent: false,
      },
      {
        source: "/dashboard/profiles/:path*",
        destination: "https://admin.trueward.guru/profiles/:path*",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
