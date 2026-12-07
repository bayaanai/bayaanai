import { createApiApp } from "../../server/app";
import type { CloudflareEnv } from "../../server/types";

const apiApp = createApiApp();

export const onRequest: PagesFunction<CloudflareEnv> = (context) => {
  return apiApp.fetch(context.request, context.env, {
    waitUntil: context.waitUntil.bind(context),
    passThroughOnException: context.passThroughOnException.bind(context),
    props: {},
  });
};
