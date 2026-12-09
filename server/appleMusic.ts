import { sign } from 'node:crypto';

export function appleMusicCredentials() {
  const team = process.env.APPLE_TEAM_ID?.trim();
  const kid = process.env.APPLE_KEY_ID?.trim();
  const key = process.env.APPLE_PRIVATE_KEY?.replaceAll('\\n', '\n').trim();
  return team && kid && key ? { team, kid, key } : null;
}

export function appleMusicToken(config: NonNullable<ReturnType<typeof appleMusicCredentials>>, origin?: string) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const body = encode({ alg: 'ES256', kid: config.kid }) + '.' +
    encode({ iss: config.team, iat, exp: iat + 300, ...(origin ? { origin: [origin] } : {}) });
  const signature = sign('sha256', Buffer.from(body), { key: config.key, dsaEncoding: 'ieee-p1363' });
  return body + '.' + signature.toString('base64url');
}
