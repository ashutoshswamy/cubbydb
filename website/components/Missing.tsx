"use client";

import { useEffect, useState } from "react";

/** Looks the address up, the way the page would have been found. */
export function Missing() {
  const [path, setPath] = useState("page");
  useEffect(() => setPath(location.pathname), []);
  return (
    <p className="lookup">
      <code>await db.get({JSON.stringify(path)});</code>
      <code>undefined</code>
    </p>
  );
}
