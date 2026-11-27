// Shared FDE / AI-engineer / backend vocabulary for match-bullets and build-capability-index.
// Whole-word matched, lowercase. Add terms as target roles change.
export const FDE_VOCAB = [
  // llm / ai
  'llm','rag','retrieval','embeddings','vector database','semantic search','prompt engineering','agents','multi-agent','agentic',
  'tool calling','function calling','mcp','a2a','evals','evaluation','guardrails','fine-tuning','langgraph','langchain','openai',
  'anthropic','azure openai','copilot','copilot studio','hallucination','observability','tracing','latency','inference','vllm',
  'voice agent','speech','chatbot','workflow automation',
  // data / platform
  'databricks','spark','snowflake','sql','etl','pipeline','airflow','kafka','dbt','data modeling','postgresql','redis','graphql','rest api',
  'microservices','event-driven','queue','asynchronous',
  // cloud / devops
  'aws','azure','gcp','lambda','sqs','kubernetes','docker','terraform','ci/cd','jenkins','github actions','prometheus','grafana','cloudwatch',
  // languages / frameworks
  'python','typescript','javascript','java','go','django','flask','fastapi','node.js','react','pytorch',
  // enterprise integration
  'servicenow','microsoft graph','power platform','teams','salesforce','sso','oauth','integration','api integration','webhook',
  // forward-deployed / customer
  'customer','stakeholder','requirements','discovery','demo','poc','proof of concept','prototype','deployment','production','on-call',
  'incident','troubleshooting','root cause','onboarding','enablement','documentation','cross-functional','communication',
  // outcomes
  'latency','throughput','reliability','scalability','cost reduction','automation','sla',
];
