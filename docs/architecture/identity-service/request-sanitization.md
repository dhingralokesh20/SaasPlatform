# Request Normalization

## Purpose

Identity Service normalizes incoming request bodies before schema validation and business processing.

The objective is to reduce inconsistencies caused by formatting differences in user-supplied data.

## Current Implementation

The normalization middleware recursively traverses request bodies.

String values are trimmed.

Fields named email or username are additionally converted to lowercase.

Nested objects and arrays are also processed.

## Request Flow

```mermaid
flowchart LR
    Request --> Normalization
    Normalization --> Validation
    Validation --> BusinessLogic
```

## Normalization vs Sanitization

Normalization makes input representation consistent.

It does not, by itself, prevent injection attacks, cross-site scripting or malicious input.

Schema validation and safe persistence remain separate responsibilities.

## Current Limitations

The current middleware trims all string values, rather than restricting transformations to explicitly approved fields.

This can also modify passwords, tokens and other values where exact character preservation may be required.

## Future Improvements

- Use field-specific normalization.
- Preserve password and token values exactly.
- Define explicit Unicode-normalization policies where appropriate.
- Test nested payload transformations.
- Keep input normalization separate from security validation.