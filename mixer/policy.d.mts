export function permissions(roles: string[]): string[];
export function spec(
  key: string,
):
  | {
      strip: string;
      field: string;
      permission: string;
      min: number;
      max: number;
      step: number;
      critical: boolean;
    }
  | undefined;
export const strips: string[];
