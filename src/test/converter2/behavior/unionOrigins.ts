export type Color = "blue" | "green";

export function maybeColor(color: Color, include: boolean) {
    return include ? color : undefined;
}

export interface Item {
    a: string;
    b: number;
}

export function key(value: keyof Item) {
    return value;
}
