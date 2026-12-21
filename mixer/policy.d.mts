export function permissions(roles: string[]): string[];
export function spec(key: string):
  | {
      strip: string;
      field: string;
      permission: string;
      min: number;
      max: number;
      step: number;
      critical: boolean;
      dsp?: boolean;
      text?: boolean;
      choices?: number[];
    }
  | undefined;
export const strips: string[];

export type Grant = { rights: string[]; channels: string[] };
export const delegable: string[];
export function allowedKey(access: Grant, key: string): boolean;
export function validateGrant(value: unknown): Grant;
