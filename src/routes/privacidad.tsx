import { createFileRoute } from "@tanstack/react-router";
import { PrivacyPolicyPage } from "../components/legal-pages";

export const Route = createFileRoute("/privacidad")({ component: PrivacyPolicyPage });
