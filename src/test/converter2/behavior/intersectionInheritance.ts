export interface First {
    prop: string;
}

export interface Second {
    prop: string;
}

export type Both = First & Second;

export interface Child extends Both {}
