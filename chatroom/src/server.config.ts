'use server';

export type ServerConfigType = {
  allowedDevOrigins: string[] | undefined;
};

const mode = process.env.NODE_ENV;

const serverConfig: ServerConfigType = {
  allowedDevOrigins:
    mode === 'development'
      ? (process.env.ALLOWED_DEV_ORIGINS ?? '')
          .split(',')
          .map((origin) => origin.trim())
          .filter((origin) => origin.length > 0)
      : undefined,
} as const;

export default serverConfig;
