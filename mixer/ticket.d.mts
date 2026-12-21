export function sign(data: object, secret: string): Promise<{ body: string; mac: string }>;
