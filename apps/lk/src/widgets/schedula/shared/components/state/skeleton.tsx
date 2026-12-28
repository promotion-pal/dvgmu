import { Card, CardContent, CardHeader } from "@/widgets/schedula/shared/ui/card";
import { Skeleton } from "@/widgets/schedula/shared/ui/skeleton";

const CommonSkeleton = () => {
  return (
    <Card>
      <CardHeader>
        <div className="flex min-w-0 items-center gap-2">
          <Skeleton className="size-6 shrink-0 rounded-full" />
          <Skeleton className="h-4 min-w-0 max-w-[150px] flex-1" />
          <Skeleton className="ml-auto h-4 w-[80px]" />
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <Skeleton className="h-4 w-[min(100%,15.625rem)]" />
        <div className="flex items-center justify-between">
          <Skeleton className="h-4 w-[100px]" />
          <Skeleton className="h-6 w-[60px] rounded-full" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-4 w-4 rounded-full" />
          <Skeleton className="h-4 w-[120px]" />
        </div>
      </CardContent>
    </Card>
  );
};

export { CommonSkeleton };
