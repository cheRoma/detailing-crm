import type { NextConfig } from 'next';

const config: NextConfig = {
  // A slim runtime image: Next traces exactly the files it needs into .next/standalone, so the
  // container does not carry the whole monorepo's node_modules.
  output: 'standalone',
  // The API address is not public. The browser never talks to it directly: every request goes
  // through this server, which holds the token in an httpOnly cookie the page cannot read.
  env: {},
  experimental: {
    serverActions: {
      // A walk-around video of a car. Matches MAX_VIDEO_BYTES in the API.
      bodySizeLimit: '100mb',
    },
  },
};

export default config;
