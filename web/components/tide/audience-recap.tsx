import { time } from "@/lib/workspace";

type Example = { at: number; text: string; intent: string; answered: boolean };
export type AudienceRecapData = {
  comments: number;
  questions: number;
  answered: number;
  intents: { name: string; count: number; examples?: Example[] }[];
  interactionExamples?: Example[];
};

function Quotes({ examples }: { examples: Example[] }) {
  return <ul className="audience-quotes">
    {examples.map(item => <li key={item.at + item.text}>
      <time dateTime={new Date(item.at).toISOString()}>{time(new Date(item.at).toISOString())}</time>
      <span>{item.text}</span>
    </li>)}
  </ul>;
}

export function AudienceRecap({ data }: { data: AudienceRecapData }) {
  if (!data.comments) return <div className="audience-recap" role="tabpanel">
    <h3>本场没有采集到观众弹幕</h3>
    <p>暂无可分析的提问或互动。下次开播时，可在AI直播助手确认是否已收到第一条弹幕。</p>
  </div>;
  return <div className="audience-recap" role="tabpanel">
    <p>共 <strong>{data.comments}</strong> 条观众弹幕，其中 <strong>{data.questions}</strong> 条咨询，{data.comments - data.questions} 条普通互动。</p>
    {data.questions > 0 && <>
      <h3>观众主要关心什么</h3>
      {data.intents.slice(0, 3).map(topic => <section className="audience-topic" key={topic.name}>
        <h4>{topic.name}<small>{topic.count} 条咨询</small></h4>
        {!!topic.examples?.length && <Quotes examples={topic.examples} />}
      </section>)}
      <p className="audience-evidence-note">已标记为已答 {data.answered} 条，待核对 {data.questions - data.answered} 条。主播口头回应情况需结合讲解记录核实。</p>
    </>}
    {!!data.interactionExamples?.length && <><h3>互动原话</h3><Quotes examples={data.interactionExamples} /></>}
  </div>;
}
