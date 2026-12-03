import { Fragment } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { breadcrumbFor } from "@/lib/route-labels";

// Where am I: Home / section / page. Shown above every page when the new
// layout switch is on. Navigation only.

export function AppBreadcrumbs() {
  const { pathname } = useLocation();
  const crumbs = breadcrumbFor(pathname);
  if (crumbs.length < 2) return null;

  return (
    <div className="px-4 md:px-6 pt-3 print:hidden">
      <Breadcrumb>
        <BreadcrumbList className="text-xs">
          {crumbs.map((c, i) => (
            <Fragment key={`${c.label}-${i}`}>
              {i > 0 && <BreadcrumbSeparator />}
              <BreadcrumbItem>
                {c.to ? (
                  <BreadcrumbLink asChild>
                    <Link to={c.to}>{c.label}</Link>
                  </BreadcrumbLink>
                ) : (
                  <BreadcrumbPage>{c.label}</BreadcrumbPage>
                )}
              </BreadcrumbItem>
            </Fragment>
          ))}
        </BreadcrumbList>
      </Breadcrumb>
    </div>
  );
}
