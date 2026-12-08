import { createFileRoute } from "@tanstack/react-router";
import { TermsOfServicePage } from "../components/legal-pages";

export const Route = createFileRoute("/terminos")({ component: TermsOfServicePage });
