"use client";

import { createContext, createElement, type ReactNode } from "react";

export const AdminBrand = createContext("ContentFlow");

export function AdminBrandProvider({ brand, children }: { brand: string; children: ReactNode }) {
  return createElement(AdminBrand.Provider, { value: brand }, children);
}
