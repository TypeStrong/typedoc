// Tests the `toString` functionality of the type models

import * as T from "../../lib/models/types.js";
import { strictEqual as equal } from "assert";
import {
    DeclarationReflection,
    ProjectReflection,
    ReflectionFlag,
    ReflectionKind,
    SignatureReflection,
} from "../../lib/models/index.js";
import { FileRegistry } from "../../lib/models/FileRegistry.js";

describe("Type.toString", () => {
    describe("Union types", () => {
        it("Does not wrap simple types", () => {
            const type = new T.UnionType([
                new T.LiteralType(1),
                new T.LiteralType(BigInt("1")),
            ]);

            equal(type.toString(), "1 | 1n");
        });

        it("Does not wrap intersection types", () => {
            const type = new T.UnionType([
                new T.IntersectionType([
                    new T.LiteralType(1),
                    new T.LiteralType(2),
                ]),
                new T.LiteralType(3),
            ]);

            equal(type.toString(), "1 & 2 | 3");
        });

        it("Wraps conditional types", () => {
            const type = new T.UnionType([
                new T.ConditionalType(
                    new T.LiteralType(1),
                    new T.LiteralType(2),
                    new T.LiteralType(3),
                    new T.LiteralType(4),
                ),
                new T.LiteralType(5),
            ]);
            equal(type.toString(), "(1 extends 2 ? 3 : 4) | 5");
        });
    });

    describe("Intersection types", () => {
        it("Does not wrap simple types", () => {
            const type = new T.IntersectionType([
                new T.LiteralType(1),
                new T.LiteralType(BigInt("1")),
            ]);

            equal(type.toString(), "1 & 1n");
        });

        it("Wraps union types", () => {
            const type = new T.IntersectionType([
                new T.UnionType([new T.LiteralType(1), new T.LiteralType(2)]),
                new T.LiteralType(3),
            ]);

            equal(type.toString(), "(1 | 2) & 3");
        });

        it("Wraps conditional types", () => {
            const type = new T.IntersectionType([
                new T.ConditionalType(
                    new T.LiteralType(1),
                    new T.LiteralType(2),
                    new T.LiteralType(3),
                    new T.LiteralType(4),
                ),
                new T.LiteralType(5),
            ]);

            equal(type.toString(), "(1 extends 2 ? 3 : 4) & 5");
        });
    });

    describe("Conditional types", () => {
        it("Wraps union types", () => {
            const type = new T.ConditionalType(
                new T.UnionType([new T.LiteralType(1), new T.LiteralType(2)]),
                new T.LiteralType("ext"),
                new T.LiteralType("true"),
                new T.LiteralType("false"),
            );
            equal(type.toString(), '(1 | 2) extends "ext" ? "true" : "false"');
        });

        it("Wraps intersection types", () => {
            const type = new T.ConditionalType(
                new T.IntersectionType([
                    new T.LiteralType(1),
                    new T.LiteralType(2),
                ]),
                new T.LiteralType("ext"),
                new T.LiteralType("true"),
                new T.LiteralType("false"),
            );
            equal(type.toString(), '(1 & 2) extends "ext" ? "true" : "false"');
        });
    });

    describe("Array types", () => {
        it("Does not wrap other array types", () => {
            const type = new T.ArrayType(
                new T.ArrayType(new T.IntrinsicType("string")),
            );
            equal(type.toString(), "string[][]");
        });

        it("Wraps union types", () => {
            const type = new T.ArrayType(
                new T.UnionType([new T.LiteralType(1), new T.LiteralType(2)]),
            );
            equal(type.toString(), "(1 | 2)[]");
        });

        it("Wraps intersection types", () => {
            const type = new T.ArrayType(
                new T.IntersectionType([
                    new T.LiteralType(1),
                    new T.LiteralType(2),
                ]),
            );
            equal(type.toString(), "(1 & 2)[]");
        });
    });

    describe("Unknown types", () => {
        const type = new T.UnknownType("foo");

        it("Should not be wrapped when root level", () => {
            equal(type.toString(), "foo");
        });

        it("Should be wrapped everywhere", () => {
            const arr = new T.ArrayType(type);
            equal(arr.toString(), "(foo)[]");

            const union = new T.UnionType([type, type]);
            equal(union.toString(), "(foo) | (foo)");

            const intersection = new T.IntersectionType([type, type]);
            equal(intersection.toString(), "(foo) & (foo)");
        });
    });

    describe("Indexed access types", () => {
        it("Renders", () => {
            const type = new T.IndexedAccessType(
                new T.IntrinsicType("string"),
                new T.LiteralType("length"),
            );

            equal(type.toString(), 'string["length"]');
        });
    });

    describe("Inferred types", () => {
        it("Renders", () => {
            const type = new T.InferredType("TFoo");
            equal(type.toString(), "infer TFoo");
        });

        it("Renders with a constraint", () => {
            const type = new T.InferredType("TFoo", new T.LiteralType(123));
            equal(type.toString(), "infer TFoo extends 123");
        });
    });

    describe("Mapped types", () => {
        it("Renders a simple case", () => {
            const type = new T.MappedType(
                "K",
                new T.LiteralType(1),
                new T.LiteralType(2),
                undefined,
                undefined,
                undefined,
            );
            equal(type.toString(), "{ [K in 1]: 2 }");
        });

        it("Renders with readonly modifiers", () => {
            const type = new T.MappedType(
                "K",
                new T.LiteralType(1),
                new T.LiteralType(2),
                "+",
                undefined,
                undefined,
            );
            equal(type.toString(), "{ readonly [K in 1]: 2 }");

            const type2 = new T.MappedType(
                "K",
                new T.LiteralType(1),
                new T.LiteralType(2),
                "-",
                undefined,
                undefined,
            );
            equal(type2.toString(), "{ -readonly [K in 1]: 2 }");
        });

        it("Renders with optional modifiers", () => {
            const type = new T.MappedType(
                "K",
                new T.LiteralType(1),
                new T.LiteralType(2),
                undefined,
                "+",
                undefined,
            );
            equal(type.toString(), "{ [K in 1]?: 2 }");

            const type2 = new T.MappedType(
                "K",
                new T.LiteralType(1),
                new T.LiteralType(2),
                undefined,
                "-",
                undefined,
            );
            equal(type2.toString(), "{ [K in 1]-?: 2 }");
        });

        it("Renders with name modifiers", () => {
            const type = new T.MappedType(
                "K",
                new T.LiteralType(1),
                new T.LiteralType(2),
                undefined,
                undefined,
                new T.LiteralType(3),
            );
            equal(type.toString(), "{ [K in 1 as 3]: 2 }");
        });
    });

    describe("Optional type", () => {
        it("Renders a simple case", () => {
            const type = new T.OptionalType(new T.LiteralType(1));
            equal(type.toString(), "1?");
        });

        it("Wraps intersections", () => {
            const type = new T.OptionalType(
                new T.IntersectionType([
                    new T.LiteralType(1),
                    new T.LiteralType(2),
                ]),
            );
            equal(type.toString(), "(1 & 2)?");
        });

        it("Wraps type operators", () => {
            const type = new T.OptionalType(
                new T.TypeOperatorType(new T.LiteralType(1), "keyof"),
            );
            equal(type.toString(), "(keyof 1)?");
        });

        it("Does not wrap type query", () => {
            const project = new ProjectReflection("test", new FileRegistry());
            const type = new T.OptionalType(
                new T.QueryType(
                    T.ReferenceType.createBrokenReference("X", project, undefined),
                ),
            );
            equal(type.toString(), "typeof X?");
        });
    });

    describe("Tuple", () => {
        it("Works with members", () => {
            const type = new T.TupleType([
                new T.OptionalType(new T.LiteralType(123)),
            ]);
            equal(type.toString(), "[123?]");
        });
    });

    describe("Type operator", () => {
        it("Does not wrap type query", () => {
            const project = new ProjectReflection("test", new FileRegistry());
            const type = new T.TypeOperatorType(
                new T.QueryType(
                    T.ReferenceType.createBrokenReference("X", project, undefined),
                ),
                "keyof",
            );
            equal(type.toString(), "keyof typeof X");
        });
    });

    describe("Predicate type", () => {
        it("Works without a type", () => {
            const type = new T.PredicateType("X", true, undefined);
            equal(type.toString(), "asserts X");
        });

        it("Works with a type", () => {
            const type = new T.PredicateType("X", false, new T.LiteralType(1));
            equal(type.toString(), "X is 1");
        });

        it("Works with asserts", () => {
            const type = new T.PredicateType("X", true, new T.LiteralType(1));
            equal(type.toString(), "asserts X is 1");
        });
    });

    describe("Reflection types", () => {
        it("Includes method signatures", () => {
            const literal = new DeclarationReflection("__type", ReflectionKind.TypeLiteral);
            const method = new DeclarationReflection("unwrap", ReflectionKind.Method, literal);
            const sig = new SignatureReflection("unwrap", ReflectionKind.CallSignature, method);
            sig.type = new T.InferredType("T");
            method.signatures = [sig];
            literal.children = [method];

            const type = new T.ReflectionType(literal);
            equal(type.toString(), "{ unwrap(): infer T }");
        });

        it("Includes each overload of optional methods", () => {
            const literal = new DeclarationReflection("__type", ReflectionKind.TypeLiteral);
            const method = new DeclarationReflection("on", ReflectionKind.Method, literal);
            method.setFlag(ReflectionFlag.Optional, true);
            const first = new SignatureReflection("on", ReflectionKind.CallSignature, method);
            first.type = new T.IntrinsicType("void");
            const second = new SignatureReflection("on", ReflectionKind.CallSignature, method);
            second.type = new T.IntrinsicType("string");
            method.signatures = [first, second];
            literal.children = [method];

            const type = new T.ReflectionType(literal);
            equal(type.toString(), "{ on?(): void; on?(): string }");
        });

        it("Includes readonly modifiers", () => {
            const literal = new DeclarationReflection("__type", ReflectionKind.TypeLiteral);
            const prop = new DeclarationReflection("shape", ReflectionKind.Property, literal);
            prop.setFlag(ReflectionFlag.Readonly, true);
            prop.type = new T.LiteralType(1);
            literal.children = [prop];

            const type = new T.ReflectionType(literal);
            equal(type.toString(), "{ readonly shape: 1 }");
        });
    });

    describe("Rest type", () => {
        it("Does not wrap simple types", () => {
            const type = new T.RestType(new T.ArrayType(new T.LiteralType(1)));
            equal(type.toString(), "...1[]");
        });
    });

    describe("Template literal type", () => {
        it("Renders", () => {
            const type = new T.TemplateLiteralType("a", [
                [new T.IntrinsicType("string"), "b"],
            ]);
            equal(type.toString(), "`a${string}b`");
        });
    });
});
