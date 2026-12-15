import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { DocumentCategory } from '@m360/database';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

import { MAX_PAGE_SIZE, PageInfo } from '../../common/graphql/pagination.js';

registerEnumType(DocumentCategory, {
  name: 'DocumentCategory',
  description: 'Tenant document or attachment classification (evidence, attachment, policy, report, export).',
});

@ObjectType('DocumentRecord', {
  description: 'Tenant-scoped document metadata backed by per-tenant S3 object storage (`@m360/storage`).',
})
export class DocumentRecordType {
  @Field(() => ID) id!: string;
  @Field(() => DocumentCategory) category!: DocumentCategory;
  @Field() filename!: string;
  @Field() contentType!: string;
  @Field(() => Int) byteSize!: number;
  @Field() sha256!: string;
  @Field(() => String, { nullable: true }) entityType!: string | null;
  @Field(() => String, { nullable: true }) entityId!: string | null;
  @Field() uploadedBy!: string;
  @Field() isSynthetic!: boolean;
  @Field(() => Date, { nullable: true }) deletedAt!: Date | null;
  @Field() createdAt!: Date;
  @Field(() => Int) version!: number;
  @Field({ description: 'Authenticated REST download path (requires OIDC + MFA + tenant + CASL).' })
  downloadPath!: string;
}

@ObjectType('DocumentEdge')
export class DocumentEdge {
  @Field() cursor!: string;
  @Field(() => DocumentRecordType) node!: DocumentRecordType;
}

@ObjectType('DocumentConnection')
export class DocumentConnection {
  @Field(() => [DocumentEdge]) edges!: DocumentEdge[];
  @Field(() => PageInfo) pageInfo!: PageInfo;
}

@ArgsType()
export class DocumentListArgs {
  @Field(() => DocumentCategory, { nullable: true })
  @IsOptional()
  @IsEnum(DocumentCategory)
  category?: DocumentCategory | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  entityType?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  entityId?: string | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsBoolean()
  includeDeleted = false;

  @Field(() => Int, { defaultValue: 20 })
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  first = 20;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  after?: string | null;
}

@InputType('DeleteDocumentInput')
export class DeleteDocumentInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

/** Validated REST upload body for `POST /api/v1/documents`. */
export class UploadDocumentBody {
  @IsEnum(DocumentCategory)
  category!: DocumentCategory;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  filename!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(120)
  contentType!: string;

  @IsString()
  @MinLength(1)
  contentBase64!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  entityType?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  entityId?: string | null;
}
