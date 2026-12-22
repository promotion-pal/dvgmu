import { Mailings } from "@/widgets/notifications";

export default function MailingsPage() {
  return (
    <section className="notifications @container mx-auto w-full max-w-[76.25rem] min-w-0 space-y-6 p-3 sm:p-6 lg:p-8">
      <h1 className="text-2xl leading-tight font-semibold tracking-tight @xl:text-3xl">Рассылки</h1>
      <Mailings />
    </section>
  );
}
