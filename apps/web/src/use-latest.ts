import { type MutableRefObject, useRef } from "react";

/** A ref that always holds the value of the latest render, for handlers and effects that must not be rebuilt when it changes. */
export function useLatest<T>(value: T): MutableRefObject<T> {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}
