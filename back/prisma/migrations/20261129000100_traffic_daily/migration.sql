CREATE TYPE "traffic_page" AS ENUM ('HOME', 'NEWS', 'ASSOCIATION', 'CONTACT', 'ARTICLE');

CREATE TABLE "traffic_daily" (
    "day" DATE NOT NULL,
    "page" "traffic_page" NOT NULL,
    "article_key" VARCHAR(36) NOT NULL DEFAULT '',
    "page_views" INTEGER NOT NULL,
    "visits" INTEGER NOT NULL,
    CONSTRAINT "traffic_daily_pkey" PRIMARY KEY ("day", "page", "article_key"),
    CONSTRAINT "traffic_daily_page_check" CHECK (
        ("page" = 'ARTICLE' AND "article_key" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
        OR ("page" <> 'ARTICLE' AND "article_key" = '')
    ),
    CONSTRAINT "traffic_daily_totals_check" CHECK ("page_views" > 0 AND "visits" BETWEEN 0 AND "page_views")
);
